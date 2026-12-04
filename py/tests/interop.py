import asyncio
import json
import sys
from pathlib import Path

from conftest import CONTEXT, params, serve

import aclp


async def smoke(consumer: Path) -> None:
    method = "input.submitted"
    input_params = params(method)
    callback: aclp.Callback[dict[str, object]] = aclp.Callback(
        handle=lambda p, ctx: {"context": [f"py:{p['sessionId']}"]}, result=CONTEXT
    )

    with serve(aclp.create_app({method: callback})) as port:
        peer = await asyncio.create_subprocess_exec(
            "node",
            "--input-type=module",
            "-e",
            Path(__file__).with_suffix(".mjs").read_text(),
            f"http://127.0.0.1:{port}/aclp",
            json.dumps(input_params),
            json.dumps(CONTEXT.schema),
            cwd=consumer,
            stdout=asyncio.subprocess.PIPE,
        )
        try:
            assert peer.stdout is not None
            url = (await asyncio.wait_for(peer.stdout.readline(), 20)).decode().strip()
            assert url, f"Node peer exited: {await peer.wait()}"
            async with aclp.AsyncClient(url) as client:
                reply = await client.request("input.submitted", input_params, CONTEXT)
            assert reply == {"context": [f"ts:{input_params['sessionId']}"]}
        finally:
            if peer.returncode is None:
                peer.kill()
            await peer.wait()


if __name__ == "__main__":
    asyncio.run(smoke(Path(sys.argv[1])))
