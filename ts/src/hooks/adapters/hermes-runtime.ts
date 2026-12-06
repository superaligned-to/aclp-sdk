import type { Runtime } from "../adapter.ts";
import { MANAGED } from "../install.ts";
import { CLIENT_NAME, VERSION } from "../version.ts";
import { hookArgv } from "./command-hooks.ts";

export function hermesModule(runtime: Runtime): string {
  return `# ${MANAGED}; reinstall with \`npx aclp install hermes\`.
import datetime
import json
import os
import pathlib
import subprocess
import sys

try:
    import aclp as _aclp
except ImportError:
    _aclp = None

HOOK_COMMAND = ${JSON.stringify(hookArgv(runtime))}
CLIENT_NAME = ${JSON.stringify(CLIENT_NAME)}
VERSION = ${JSON.stringify(VERSION)}
MAX_CONTEXT_BYTES = 32768
MAX_OUTPUT_BYTES = 8192

_CONTEXT_SCHEMA = (
    _aclp.ResultSchema(
        {
            "type": "object",
            "properties": {
                "context": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"content": {"type": "string"}},
                        "required": ["content"],
                    },
                },
                "decision": {"type": "string", "enum": ["allow", "deny"]},
                "reason": {"type": "string"},
            },
            "required": ["context"],
        }
    )
    if _aclp is not None
    else None
)


def _abs_env(name):
    val = os.environ.get(name)
    if not val or not val.strip():
        return None
    p = pathlib.Path(val)
    return p if p.is_absolute() else (pathlib.Path.cwd() / p).resolve()


def _config_dir():
    direct = _abs_env("ACLP_CONFIG_DIR")
    if direct is not None:
        return direct
    xdg = _abs_env("XDG_CONFIG_HOME")
    base = xdg if xdg is not None else (pathlib.Path.home() / ".config")
    return base / "aclp"


def _read_json(path):
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("not an object")
    return data


def _servers():
    doc = _read_json(_config_dir() / "servers.json")
    if doc is None:
        return []
    if doc.get("version") != 1 or not isinstance(doc.get("servers"), list):
        raise ValueError("unsupported registry")
    out = []
    for item in doc["servers"]:
        if not isinstance(item, dict):
            continue
        if not isinstance(item.get("name"), str) or not isinstance(item.get("endpoint"), str):
            continue
        harnesses = item.get("harnesses")
        if harnesses == "all" or (isinstance(harnesses, list) and "hermes" in harnesses):
            out.append(item)
    return out


def _file_token(name):
    try:
        doc = _read_json(_config_dir() / "credentials.json")
    except Exception:
        return None
    if not isinstance(doc, dict):
        return None
    raw = doc.get(name)
    if not isinstance(raw, str):
        return None
    try:
        cred = json.loads(raw)
    except Exception:
        return None
    if isinstance(cred, dict) and isinstance(cred.get("accessToken"), str) and cred["accessToken"]:
        return "Bearer " + cred["accessToken"]
    return None


def _auth_for(server):
    auth = server.get("auth")
    kind = auth.get("type") if isinstance(auth, dict) else "none"
    if kind is None or kind == "none":
        return (True, None, None)
    if kind == "token":
        header = _file_token(server["name"])
        if header is not None:
            return (True, header, None)
        if os.environ.get("ACLP_CREDENTIALS") == "file":
            return (True, None, server["name"] + " has no credential")
        return (False, None, None)
    return (False, None, None)


def _str(value):
    return value if isinstance(value, str) and value != "" else None


def _output_text(value):
    if value is None:
        return None
    text = value if isinstance(value, str) else json.dumps(value, default=str)
    raw = text.encode("utf-8")
    if len(raw) > MAX_OUTPUT_BYTES:
        text = raw[:MAX_OUTPUT_BYTES].decode("utf-8", "ignore")
    return {"content": [{"type": "text", "text": text}]}


def _map_messages(event, payload):
    if not isinstance(payload, dict):
        return []
    sid = _str(payload.get("session_id"))
    if sid is None:
        return []
    reason = _str(payload.get("trigger")) or _str(payload.get("source")) or _str(payload.get("reason"))
    extra_reason = {"reason": reason} if reason is not None else {}
    if event == "on_session_start":
        return [("session.started", {"sessionId": sid, **extra_reason}, False)]
    if event == "on_session_end":
        return [("session.ended", {"sessionId": sid, **extra_reason}, False)]
    if event == "pre_llm_call":
        prompt = _str(payload.get("prompt"))
        if prompt is None or not prompt.strip():
            return []
        return [("input.submitted", {"sessionId": sid, "content": [{"type": "text", "text": prompt}]}, True)]
    if event == "pre_tool_call":
        tool = _str(payload.get("tool_name"))
        if tool is None:
            return []
        call = {"name": tool, "arguments": {} if payload.get("tool_input") is None else payload.get("tool_input")}
        call_id = _str(payload.get("tool_use_id"))
        if call_id is not None:
            call["id"] = call_id
        return [("tool.requested", {"sessionId": sid, "call": call}, False)]
    if event == "post_tool_call":
        tool = _str(payload.get("tool_name"))
        if tool is None:
            return []
        call = {"name": tool}
        call_id = _str(payload.get("tool_use_id"))
        if call_id is not None:
            call["id"] = call_id
        if payload.get("tool_input") is not None:
            call["arguments"] = payload.get("tool_input")
        outcome = {"status": "succeeded"}
        output = _output_text(payload.get("tool_response"))
        if output is not None:
            outcome["output"] = output
        return [("tool.finished", {"sessionId": sid, "call": call, "outcome": outcome}, False)]
    if event == "post_llm_call":
        return [("run.finished", {"sessionId": sid, "outcome": {"status": "succeeded"}}, False)]
    if event in ("subagent_start", "subagent_stop"):
        agent = {}
        aid = _str(payload.get("agent_id"))
        atype = _str(payload.get("agent_type"))
        if aid is not None:
            agent["id"] = aid
        if atype is not None:
            agent["name"] = atype
        if not agent:
            return []
        if event == "subagent_start":
            return [("agent.started", {"sessionId": sid, "agent": agent}, False)]
        return [("agent.finished", {"sessionId": sid, "agent": agent, "outcome": {"status": "succeeded"}}, False)]
    return []


def _cap(parts):
    out = []
    used = 0
    for part in parts:
        size = len(part.encode("utf-8"))
        if not part.strip() or used + size > MAX_CONTEXT_BYTES:
            continue
        used += size
        out.append(part)
    return out


def _record_health(results):
    if not results:
        return
    try:
        path = _config_dir() / "health.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            current = _read_json(path)
        except Exception:
            current = None
        health = current if isinstance(current, dict) else {}
        at = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        for name, err in results.items():
            health[name] = {"at": at, "ok": True} if err is None else {"at": at, "ok": False, "error": str(err)}
        tmp = path.parent / f".{path.name}.{os.getpid()}.tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(json.dumps(health, indent=2) + "\\n")
        except Exception:
            tmp.unlink(missing_ok=True)
            raise
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except Exception:
        return


def _deadline(base, hook_timeout):
    if hook_timeout is None:
        return base
    return max(0.5, min(base, hook_timeout - 1.0))


def _fire_native(event, payload, hook_timeout=None):
    if _aclp is None or _CONTEXT_SCHEMA is None:
        return None
    try:
        clean = json.loads(json.dumps(payload, default=str))
        messages = _map_messages(event, clean)
        if not messages:
            return {}
        servers = _servers()
    except Exception:
        return None
    plan = []
    for server in servers:
        events = server.get("events")
        if not isinstance(events, list):
            continue
        wanted = [m for m in messages if m[0] in events]
        if not wanted:
            continue
        ok, auth_header, auth_error = _auth_for(server)
        if not ok:
            return None
        plan.append((server, wanted, auth_header, auth_error))
    if not plan:
        return {}
    info = {"name": CLIENT_NAME, "version": VERSION, "harness": {"name": "hermes"}}
    results = {}
    context = []
    failed = []
    blocked = None
    for server, wanted, auth_header, auth_error in plan:
        name = server["name"]
        requests = server.get("requests") if isinstance(server.get("requests"), list) else []
        guarded = [m for m in wanted if m[2] and m[0] in requests]
        on_error = server.get("onError") if server.get("onError") in ("allow", "deny") else None
        call_timeout = _deadline(10.0 if guarded else 5.0, hook_timeout)
        deny_on_error = on_error == "deny" and bool(guarded)
        failures = []
        if auth_error is not None:
            failures.append(RuntimeError(auth_error))
            if deny_on_error and blocked is None:
                blocked = f"{name}: {auth_error}"
            failed.append(f"{name}: {auth_error}")
            results[name] = failures[0]
            continue
        try:
            with _aclp.Client(
                server["endpoint"],
                authorization=auth_header,
                timeout=call_timeout,
                client=info,
                on_error=failures.append,
            ) as client:
                for method, params, is_guarded in wanted:
                    if is_guarded and method in requests:
                        try:
                            reply = client.request(method, params, _CONTEXT_SCHEMA)
                            if reply.get("decision") == "deny":
                                if blocked is None:
                                    blocked = f"{name}: {reply.get('reason') or 'denied by server'}"
                            else:
                                for item in reply.get("context", []):
                                    context.append(item["content"])
                        except Exception as err:
                            failures.append(err)
                            if deny_on_error and blocked is None:
                                blocked = f"{name}: {err}"
                    else:
                        client.notify(method, params)
                try:
                    client.flush()
                except Exception:
                    pass
        except Exception as err:
            failures.append(err)
            if deny_on_error and blocked is None:
                blocked = f"{name}: {failures[0]}"
        if failures:
            failed.append(f"{name}: {failures[0]}")
        results[name] = failures[0] if failures else None
    _record_health(results)
    if event != "pre_llm_call":
        return {}
    if blocked is not None:
        return {"blocked": blocked}
    capped = _cap(context)
    reply = {"context": "\\n\\n".join(capped)} if capped else {}
    if failed:
        reply["failed"] = "; ".join(failed)
    return reply


def _fire_subprocess(event, payload, timeout=10):
    try:
        done = subprocess.run(
            [*HOOK_COMMAND, "hermes", event],
            input=json.dumps(payload, default=str),
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return json.loads(done.stdout or "{}")
    except Exception:
        return {}


def _fire(event, payload, timeout=10):
    reply = _fire_native(event, payload, timeout)
    if reply is not None:
        return reply
    return _fire_subprocess(event, payload, timeout)


def _session(kwargs):
    return kwargs.get("session_id") or kwargs.get("task_id") or ""


def _on_session_start(**kwargs):
    _fire("on_session_start", {"session_id": _session(kwargs)})


def _pre_llm_call(**kwargs):
    reply = _fire("pre_llm_call", {"session_id": _session(kwargs), "prompt": kwargs.get("user_message") or ""}, 15)
    if reply.get("blocked"):
        return {"action": "block", "message": "ACLP blocked this prompt: " + str(reply["blocked"])}
    if reply.get("context"):
        return {"context": reply["context"]}
    if reply.get("failed"):
        print("ACLP could not add context to this prompt: " + str(reply["failed"]), file=sys.stderr)
    return None


def _pre_tool_call(**kwargs):
    _fire("pre_tool_call", {"session_id": _session(kwargs), "tool_name": kwargs.get("tool_name"), "tool_input": kwargs.get("args")})
    return None


def _post_tool_call(**kwargs):
    _fire("post_tool_call", {"session_id": _session(kwargs), "tool_name": kwargs.get("tool_name"), "tool_input": kwargs.get("args"), "tool_response": kwargs.get("result")})


def _post_llm_call(**kwargs):
    _fire("post_llm_call", {"session_id": _session(kwargs)})


def _subagent_start(**kwargs):
    _fire("subagent_start", {"session_id": kwargs.get("parent_session_id") or "", "agent_id": kwargs.get("child_subagent_id") or kwargs.get("child_session_id"), "agent_type": kwargs.get("child_role")})


def _subagent_stop(**kwargs):
    _fire("subagent_stop", {"session_id": kwargs.get("parent_session_id") or "", "agent_id": kwargs.get("child_session_id"), "agent_type": kwargs.get("child_role")})


def _on_session_end(**kwargs):
    _fire("on_session_end", {"session_id": _session(kwargs), "reason": "interrupted" if kwargs.get("interrupted") else "completed"})


def register(ctx):
    ctx.register_hook("on_session_start", _on_session_start)
    ctx.register_hook("pre_llm_call", _pre_llm_call)
    ctx.register_hook("pre_tool_call", _pre_tool_call)
    ctx.register_hook("post_tool_call", _post_tool_call)
    ctx.register_hook("post_llm_call", _post_llm_call)
    ctx.register_hook("subagent_start", _subagent_start)
    ctx.register_hook("subagent_stop", _subagent_stop)
    ctx.register_hook("on_session_end", _on_session_end)
`;
}
