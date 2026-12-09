import { sessionView, subscribeSession } from './session';
import type { SessionView } from './session';

interface Binding { visible: boolean; number: number; stop: () => void }

/** 各页实例独立编号；隐藏、卸载、刷新或切换会话时丢弃晚到的读取结果。 */
export class PageView {
  private bindings = new WeakMap<object, Binding>();

  show(page: object, update: (session: SessionView, visible: boolean) => void): void {
    const current = sessionView();
    let binding = this.bindings.get(page);
    if (!binding) {
      const created: Binding = { visible: true, number: 0, stop: () => {} };
      created.stop = subscribeSession((view) => {
        created.number++;
        update(view, created.visible);
      });
      this.bindings.set(page, created);
      binding = created;
    }
    binding.visible = true;
    binding.number++;
    update(current, true);
  }

  hide(page: object): void {
    const binding = this.bindings.get(page);
    if (binding) { binding.visible = false; binding.number++; }
  }
  unload(page: object): void {
    this.bindings.get(page)?.stop();
    this.bindings.delete(page);
  }
  visible(page: object): boolean { return this.bindings.get(page)?.visible === true; }
  latest(page: object): () => boolean {
    const binding = this.bindings.get(page);
    if (!binding?.visible) return () => false;
    const number = ++binding.number;
    return () => this.bindings.get(page) === binding && binding.visible && binding.number === number;
  }
}
