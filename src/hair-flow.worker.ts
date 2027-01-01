// Works out the hair cards' flow field (src/hair-flow.ts) off the main thread.
import { flowField, type FlowInput } from './hair-flow';

const self_ = self as unknown as { onmessage: ((e: MessageEvent<FlowInput[]>) => void) | null; postMessage(m: Float32Array[], transfer: ArrayBuffer[]): void };
self_.onmessage = (e) => {
  const flows = e.data.map(flowField);
  self_.postMessage(flows, flows.map((f) => f.buffer as ArrayBuffer));
};
