// The locked jsdom parser supplies DOM primitives only. No page script,
// subresource loading, browser profile or network service is used.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { JSDOM } from "jsdom";

let page, ids, nodes;
function load(html) {
  page?.window.close();
  page = new JSDOM(html);
  const { document } = page.window;
  const walker = document.createTreeWalker(document);
  nodes = [document];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  ids = new Map(nodes.map((node, id) => [node, id]));
  return {
    root: ids.get(document.documentElement),
    nodes: nodes.map((node) => ({
      type: node.nodeType, tag: node.localName ?? "", value: node.nodeValue,
      parent: ids.get(node.parentNode) ?? -1, first: ids.get(node.firstChild) ?? -1,
      next: ids.get(node.nextSibling) ?? -1,
    })),
  };
}

function reply({ action, value, id }) {
  if (action === "load") return load(value);
  if (action === "query") return [...page.window.document.querySelectorAll(value)].map((node) => ids.get(node));
  const node = nodes[id];
  if (action === "text") return node.textContent;
  if (action === "attribute") return node.getAttribute(value);
  throw Error("Unexpected DOM operation");
}

const child = spawn("./renderer", ["--gtest_output=json:cases.json", "--gtest_brief=1"],
  { stdio: ["pipe", "inherit", "inherit", "pipe"] });
const closed = new Promise((resolve) => child.once("close", resolve));
try {
  for await (const line of createInterface({ input: child.stdio[3] })) {
    const result = reply(JSON.parse(line));
    if (result === undefined) throw Error("Missing fixture response");
    child.stdin.write(JSON.stringify(result) + "\n");
  }
  if (await closed !== 0) throw Error("Renderer check failed");
} finally {
  page?.window.close();
  if (child.exitCode === null) child.kill();
}
