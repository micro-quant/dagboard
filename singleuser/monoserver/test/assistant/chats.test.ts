// The saved chats: each thread the assistant answers in is kept in the browser, listed latest
// first with its first question as its title, opened again in a monoserver started afresh, and
// deleted. Past the most kept, the one that changed longest ago goes.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { CHATS_DELETE, CHATS_LIST, CHATS_OPEN, type SavedChat } from '@microquant/contracts/assistant';
import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { Chats, IndexedDBChatStorage, MemoryChatStorage, says, ScriptedEngine, ThreadStore } from '../../src/assistant/index.ts';
import { ASK, CREATE_THREAD, failure, HISTORY, keyed, monoserver } from './setup.ts';

type Client = ReturnType<typeof monoserver>['client'];

async function ask(client: Client, question: string): Promise<string> {
  const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: question })) as { thread: { id: string } };
  await client.unary(ASK, { threadId: thread.id, question }, { metadata: keyed() });
  return thread.id;
}

const list = async (client: Client): Promise<SavedChat[]> => ((await client.unary(CHATS_LIST, {})) as { chats: SavedChat[] }).chats;

describe('saved chats', () => {
  it('lists each chat with its first question, opens it in a new monoserver to ask again, and deletes it', async () => {
    const storage = new MemoryChatStorage();
    const first = monoserver(new ScriptedEngine([says('Hello.')]).factory(), { chatStorage: storage });
    const threadId = await ask(first.client, 'Make a dagboard of CO2 at Mauna Loa');
    await expect(list(first.client)).resolves.toEqual([
      { id: threadId, title: 'Make a dagboard of CO2 at Mauna Loa', updatedAt: expect.any(String), messages: 2 },
    ]);

    // After a reload, the monoserver has no threads, but the chat is still saved
    const engine = new ScriptedEngine([says('Here it is again.')]);
    const second = monoserver(engine.factory(), { chatStorage: storage });
    expect((await failure(second.client.unary(HISTORY, { threadId }))).code).toBe(Code.NOT_FOUND);
    await expect(second.client.unary(CHATS_OPEN, { id: threadId })).resolves.toMatchObject({ thread: { id: threadId } });
    const { messages } = (await second.client.unary(HISTORY, { threadId })) as { messages: { role: string; content: string }[] };
    expect(messages.map(({ role, content }) => [role, content])).toEqual([['user', 'Make a dagboard of CO2 at Mauna Loa'], ['assistant', 'Hello.']]);

    await second.client.unary(ASK, { threadId, question: 'And again?' }, { metadata: keyed() });
    expect(engine.requests[0].messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
    await expect(list(second.client)).resolves.toMatchObject([{ id: threadId, messages: 4 }]);

    await second.client.unary(CHATS_DELETE, { id: threadId });
    await expect(list(second.client)).resolves.toEqual([]);
    const gone = await failure(second.client.unary(CHATS_OPEN, { id: threadId }));
    expect(gone).toMatchObject({ code: Code.NOT_FOUND, message: 'That chat is no longer saved' });
    expect((await failure(second.client.unary(CHATS_OPEN, { id: '' }))).code).toBe(Code.INVALID_ARGUMENT);
  });

  it('keeps no empty thread, and gives a long question as a title cut short on one line', async () => {
    const storage = new MemoryChatStorage();
    const { client } = monoserver(new ScriptedEngine([says('Sure.')]).factory(), { chatStorage: storage });
    await client.unary(CREATE_THREAD, { initialMessage: '' });
    await expect(list(client)).resolves.toEqual([]);
    await ask(client, `Plot\n\n${'the yield curve '.repeat(10)}`);
    const [chat] = await list(client);
    expect(chat.title).toHaveLength(80);
    expect(chat.title).toMatch(/^Plot the yield curve .*…$/);
  });

  it('keeps the latest chats past the most kept, dropping the one that changed longest ago', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    const threads = new ThreadStore({ now: () => (now += 1000) });
    const storage = new MemoryChatStorage();
    const chats = new Chats({ storage, threads, max: 2 });
    threads.onSave((state) => void chats.save(state));
    const ids = ['a', 'b', 'c'].map((question) => {
      const thread = threads.create('', question);
      threads.save({ thread, messages: [] }, threads.message('assistant', 'ok'));
      return thread.id;
    });
    await expect(chats.list()).resolves.toEqual([
      expect.objectContaining({ id: ids[2], title: 'c' }),
      expect.objectContaining({ id: ids[1], title: 'b' }),
    ]);
  });

  it('keeps chats in IndexedDB, in a database of their own', async () => {
    const indexedDB = new IDBFactory();
    const threads = new ThreadStore();
    const chats = new Chats({ storage: new IndexedDBChatStorage({ indexedDB }), threads });
    const state = { thread: threads.create('', ''), messages: [threads.message('user', 'Hi')] };
    await chats.save(state);
    const reopened = new Chats({ storage: new IndexedDBChatStorage({ indexedDB }), threads: new ThreadStore() });
    await expect(reopened.list()).resolves.toEqual([expect.objectContaining({ id: state.thread.id, title: 'Hi', messages: 1 })]);
    await reopened.delete(state.thread.id);
    await expect(reopened.list()).resolves.toEqual([]);
  });
});
