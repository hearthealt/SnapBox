import { clearShareCache } from './platform/share';
import { hideOutbox, showOutbox } from './state/outbox';

App({
  onLaunch() { clearShareCache(); },
  onShow() { showOutbox(); },
  onHide() { hideOutbox(); },
});
