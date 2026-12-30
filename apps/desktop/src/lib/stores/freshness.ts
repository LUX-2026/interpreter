// 命令回复和状态事件写的是同一份界面状态，但回复可能晚到。事件是按应用顺序到达的
// （后端丢掉过期的），所以规则只有一条：发起之后来过事件，这份回复就不算数。
export class Freshness {
  private seen = 0;

  /** 收到一条状态事件时调用。 */
  touch(): void {
    this.seen += 1;
  }

  /** 发起请求前取一个标记；回来时调用它，`true` = 期间没有更新的事件。 */
  mark(): () => boolean {
    const at = this.seen;
    return () => at === this.seen;
  }
}
