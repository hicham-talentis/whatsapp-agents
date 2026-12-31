/** The dots stay at least this long: answers often arrive faster than the eye can follow. */
const MIN_TYPING_MS = 700;

const SCRIPT = `
(() => {
  const { label, defaultText } = document.currentScript.dataset;
  const panel = document.currentScript.parentElement;
  const chat = panel.querySelector('.chat');
  let busy = false;
  const bubble = (side, text) => {
    const el = document.createElement('div');
    el.className = 'bubble ' + side;
    el.textContent = text;
    chat.append(el);
    return el;
  };
  panel.addEventListener('submit', (event) => {
    const form = event.target;
    if (form.getAttribute('action') !== '/admin/simulate') return;
    if (busy) return event.preventDefault();
    const data = new FormData(form);
    const message =
      data.get('voice') || data.get('audio')?.size > 0 ? '🎙️ Note vocale'
      : data.get('fixture') ? '📄 ' + data.get('fixture')
      : String(data.get('text') ?? '').trim() || defaultText;
    if (!message) return;
    event.preventDefault();
    busy = true;
    chat.querySelector('.chat-empty')?.remove();
    bubble('in', message);
    const typing = bubble('out typing', label);
    for (let i = 0; i < 3; i++) typing.append(document.createElement('i'));
    chat.scrollIntoView({ block: 'nearest' });
    setTimeout(() => form.submit(), ${MIN_TYPING_MS});
  });
  // Back button: the browser may restore the page with its dots still running.
  addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
})();
`;

/**
 * Place it last inside the simulator card: shows the message being sent and a "typing" bubble
 * while the server works. Optional comfort: without JavaScript, the forms post exactly as before.
 */
export function TypingIndicator({ label, defaultText }: { label: string; defaultText?: string }) {
  return (
    <script
      data-label={label}
      data-default-text={defaultText}
      dangerouslySetInnerHTML={{ __html: SCRIPT }}
    />
  );
}
