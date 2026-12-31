const { parentPort, workerData } = require("node:worker_threads");
const { assist } = require("../intelligence/assistant.cjs");

const { project, request } = workerData;
parentPort.postMessage(assist(project, request));
