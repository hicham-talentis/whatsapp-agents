export interface ChatMessage {
  id: string;
  direction: 'in' | 'out';
  text: string;
  meta?: string;
  /** A line under the bubble, about how the message was made. */
  note?: string | undefined;
}

/** A WhatsApp-like thread: customer on the left, business on the right. */
export function ChatThread({ messages, empty }: { messages: ChatMessage[]; empty: string }) {
  return (
    <div className="chat-scroll">
      <div className="chat" role="log" aria-live="polite">
        {messages.length === 0 ? <p className="chat-empty">{empty}</p> : null}
        {messages.map((m) => (
          <div key={m.id} className={`bubble ${m.direction}`}>
            {m.text}
            {m.meta ? <span className="meta">{m.meta}</span> : null}
            {m.note ? <span className="note">{m.note}</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
