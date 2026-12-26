// Чат фахівець ↔ клієнт: текст і фото, нові повідомлення з'являються одразу.
import { useEffect, useRef, useState } from 'preact/hooks';
import { dayLabel, errText, notify, sb, timeLabel, uploadPhoto, type Message } from './lib';
import { Icon, Photo, PhotoPick, Spinner, toast } from './ui';
import { t } from './i18n';

export function Chat(props: { linkId: string; clientId: string; meId: string; otherName: string }) {
  const [msgs, setMsgs] = useState<Message[] | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setMsgs(null);
    sb.from('messages')
      .select('*')
      .eq('link_id', props.linkId)
      .order('created_at', { ascending: false })
      .limit(200)
      .then(({ data }) => {
        if (live) setMsgs((data || []).reverse() as Message[]);
      });
    sb.rpc('mark_read', { p_link: props.linkId }).then(() => dispatchEvent(new Event('trenuno-read')));

    const ch = sb
      .channel(`chat-${props.linkId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `link_id=eq.${props.linkId}` }, (p) => {
        const m = p.new as Message;
        setMsgs((a) => (a && !a.some((x) => x.id === m.id) ? [...a, m] : a));
        if (m.sender_id !== props.meId) sb.rpc('mark_read', { p_link: props.linkId }).then(() => dispatchEvent(new Event('trenuno-read')));
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => {
        setMsgs((a) => a && a.filter((x) => x.id !== (p.old as Message).id));
      })
      .subscribe();
    return () => {
      live = false;
      sb.removeChannel(ch);
    };
  }, [props.linkId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs?.length]);

  async function send(body: string, photo?: File) {
    if (!body.trim() && !photo) return;
    setSending(true);
    try {
      const photo_path = photo ? await uploadPhoto(props.clientId, 'chat', photo) : null;
      const { data, error } = await sb
        .from('messages')
        .insert({ link_id: props.linkId, sender_id: props.meId, body: body.trim(), photo_path })
        .select()
        .single();
      if (error) throw error;
      setMsgs((a) => (a && !a.some((x) => x.id === data.id) ? [...a, data as Message] : a));
      setText('');
      notify('message', data.id);
    } catch (e) {
      toast(errText(e));
    } finally {
      setSending(false);
    }
  }

  async function remove(m: Message) {
    if (!confirm(t("Видалити це повідомлення?"))) return;
    const { error } = await sb.from('messages').delete().eq('id', m.id);
    if (error) toast(errText(error));
    else setMsgs((a) => a && a.filter((x) => x.id !== m.id));
  }

  if (!msgs) return <Spinner />;
  let lastDay = '';
  return (
    <div class="chat">
      <div class="msgs">
        {!msgs.length && <p class="muted center">{t("Напишіть")} {props.otherName} {t("перше повідомлення 👋")}</p>}
        {msgs.map((m) => {
          const d = dayLabel(m.created_at);
          const sep = d !== lastDay;
          lastDay = d;
          const mine = m.sender_id === props.meId;
          return (
            <>
              {sep && <div class="day-sep">{d}</div>}
              <div class={'msg ' + (mine ? 'mine' : 'theirs')} key={m.id} onDblClick={() => mine && remove(m)}>
                {m.photo_path && <Photo path={m.photo_path} class="msg-photo" />}
                {m.body && <div class="msg-text">{m.body}</div>}
                <div class="msg-time">
                  {timeLabel(m.created_at)}
                  {mine && (m.read_at ? ' ✓✓' : ' ✓')}
                </div>
              </div>
            </>
          );
        })}
        <div ref={bottom} />
      </div>
      <form
        class="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
      >
        <PhotoPick class="icon-btn" label="" onPick={(f) => send(text, f)} />
        <textarea
          rows={1}
          value={text}
          placeholder={t("Повідомлення")}
          onInput={(e) => {
            const el = e.target as HTMLTextAreaElement;
            setText(el.value);
            el.style.height = 'auto';
            el.style.height = Math.min(el.scrollHeight, 140) + 'px';
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) {
              e.preventDefault();
              send(text);
            }
          }}
        />
        <button class="icon-btn send" disabled={sending || !text.trim()} aria-label={t("Надіслати")}>
          {sending ? <span class="mini-spin" /> : <Icon n="send" />}
        </button>
      </form>
    </div>
  );
}
