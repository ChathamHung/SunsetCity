// Central event bus. Systems emit here; UI and audio subscribe.
import { createEventBus } from './utils.js';
export const events = createEventBus();
export default events;
