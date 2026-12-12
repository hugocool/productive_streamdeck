import { listStreamDecks, openStreamDeck, StreamDeck } from '@elgato-stream-deck/node';
import { LayerDeck } from './layerDeck';

let stopping = false;
let disconnect: (() => void) | undefined;

function stop(): void {
  stopping = true;
  disconnect?.();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

/** Connect only to the 15-key models. Re-open after sleep or unplugging. */
async function run(): Promise<void> {
  let waiting = false;
  while (!stopping) {
    let device: StreamDeck | undefined;
    let board: LayerDeck | undefined;
    try {
      const target = (await listStreamDecks()).find((item) =>
        ['original', 'originalv2', 'original-mk2'].includes(item.model)
      );
      if (!target || stopping) throw Error('Deck absent');
      device = await openStreamDeck(target.path, { resetToLogoOnClose: true });
      if (stopping) break;
      console.log('Connected:', device.PRODUCT_NAME, device.ICON_SIZE);
      waiting = false;
      const ended = new Promise<void>((resolve) => {
        disconnect = resolve;
      });
      device.on('error', disconnect!);
      board = new LayerDeck(device, disconnect!);
      await board.start();
      await ended;
    } catch {
      if (!waiting && !stopping)
        console.error('Waiting for the 15-key Deck. Check USB access and saved views.');
      waiting = true;
    } finally {
      disconnect = undefined;
      board?.close();
      await device?.close().catch(() => {});
    }
    if (!stopping) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}
void run();
