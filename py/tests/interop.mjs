import assert from "node:assert/strict";
import { createClient, createServer, defineResult } from "@superaligned/aclp";

const [url, input, schema] = process.argv.slice(1);
const params = JSON.parse(input);
const context = defineResult(JSON.parse(schema));
const method = "input.submitted";
const reply = await createClient({ url }).request(method, params, context);
assert.deepEqual(reply, { context: [`py:${params.sessionId}`] });

const server = createServer({
  [method]: {
    result: context,
    handle: ({ sessionId }) => ({ context: [`ts:${sessionId}`] }),
  },
});
server.listen(0, "127.0.0.1", () => {
  console.log(`http://127.0.0.1:${server.address().port}/aclp`);
});
