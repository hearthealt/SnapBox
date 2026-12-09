import { backToInbox } from '../../platform/routes';

type Props = { title: string; back: boolean; search: boolean };
type Data = { status: number; bar: number; tail: number; bottomPad: number };
Component<Props, Data, { leave(): void; find(): void }>({
  properties: {
    title: { type: String, value: '' }, back: { type: Boolean, value: false }, search: { type: Boolean, value: false },
  },
  data: { status: 24, bar: 44, tail: 96, bottomPad: 0 },
  lifetimes: {
    attached() {
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
      const status = Math.max(info.statusBarHeight || 0, 0);
      const menu = wx.getMenuButtonBoundingClientRect();
      const valid = menu.top >= status && menu.bottom > menu.top && menu.left > 0 && menu.right > menu.left
        && menu.right <= info.windowWidth + 1;
      // Keep text and control faces on the native capsule's center, even when its row is shorter than our tap target.
      const capsuleRow = valid ? (menu.bottom + menu.top - 2 * status) : 44;
      const bar = Math.max(44, capsuleRow);
      this.setData({ status, bar, bottomPad: bar - capsuleRow, tail: valid ? info.windowWidth - menu.left + 8 : 96 });
    },
  },
  methods: { leave() { backToInbox(); }, find() { this.triggerEvent('search'); } },
});
