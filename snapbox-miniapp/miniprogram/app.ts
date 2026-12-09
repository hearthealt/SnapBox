import { restoreSession } from './state/session';
import { clearShareCache } from './platform/share';

App({
  onLaunch() { clearShareCache(); },
  onShow() { void restoreSession(); },
});
