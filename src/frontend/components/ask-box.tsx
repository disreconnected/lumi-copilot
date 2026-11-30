// The ask_user box under the streaming message: the generation waits for the answer (or Stop).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AskState } from '../controller/types';

export function AskBox({ ask, onSubmit }: { ask: AskState; onSubmit(askId: string, answer: string): void }) {
    const [text, setText] = useState('');
    const input = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        input.current?.focus();
    }, []);

    const submit = () => {
        const answer = text.trim();
        if (answer) onSubmit(ask.askId, answer);
    };

    return (
        <div class="lcp-ask">
            {ask.context && <div class="lcp-ask-context">{ask.context}</div>}
            <div class="lcp-ask-question">{ask.question}</div>
            <textarea
                ref={input}
                class="lcp-input lcp-textarea lcp-ask-input"
                rows={2}
                placeholder="Your answer…"
                value={text}
                onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
                    e.preventDefault();
                    submit();
                }}
            />
            <button type="button" class="lcp-btn lcp-primary lcp-ask-submit" onClick={submit}>Submit Answer</button>
        </div>
    );
}
