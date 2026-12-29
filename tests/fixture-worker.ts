import { createApp } from '../src/index';
import { recordedClient } from './recorded';

// Serves the recorded data only. It never contacts Companies House and needs no API key.
export default createApp({ client: () => recordedClient().client });
