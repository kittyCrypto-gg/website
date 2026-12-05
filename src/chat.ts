import { createChatView } from "./chat/view.ts";
import { createChatSession } from "./chat/session.ts";
import { createChatSender } from "./chat/send.ts";
import { loadNick, setCookie } from "./chat/nickname.ts";

export type { ChatMessage } from "./chat/types.ts";
export { fetchUserIP } from "./chat/send.ts";

export async function mountChat(): Promise<() => void> {
    const roomEl = document.getElementById("chatroom");
    const nickEl = document.getElementById("nickname");
    const msgEl = document.getElementById("message") as HTMLInputElement | null;
    const sendBtn = document.getElementById("send-button");
    if (!roomEl || !(nickEl instanceof HTMLInputElement) || !msgEl || !sendBtn) {
        throw new Error("Chat route is missing its controls");
    }
    const listeners = new AbortController();

    const view = createChatView(roomEl);
    const session = createChatSession((messages) => {
        void view.showChat(messages);
    });
    const sendMsg = createChatSender({
        nickEl,
        msgEl,
        getSessionToken: session.getSessionToken,
        showChat: view.showChat,
        rmPending: view.rmPending,
        syncCluster: view.syncCluster,
        saveNickname: (nick) => setCookie("nickname", nick)
    });

    nickEl.addEventListener("input", () => {
        setCookie("nickname", nickEl.value.trim());
    }, { signal: listeners.signal });
    sendBtn.addEventListener("click", () => {
        void sendMsg();
    }, { signal: listeners.signal });
    msgEl.addEventListener("keypress", (event: KeyboardEvent) => {
        if (event.key !== "Enter") return;
        void sendMsg();
    }, { signal: listeners.signal });

    loadNick(nickEl);
    await view.initCluster();
    session.start();
    window.scrollTo(0, document.body.scrollHeight);

    return () => {
        listeners.abort();
        session.stop();
        view.dispose();
    };
}
