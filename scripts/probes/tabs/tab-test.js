// Keep a named background target available to the disposable test runner.
// The fixture itself never reads tabs or listens for website messages.
globalThis.chrome.runtime.onInstalled.addListener(() => {});
globalThis.chrome.runtime.onStartup.addListener(() => {});
