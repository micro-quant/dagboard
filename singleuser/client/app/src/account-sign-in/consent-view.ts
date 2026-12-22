// The consent's DOM on the sign-in page: the ways to sign in, then what the client asks,
// with Allow and Deny. It writes text only, never HTML, since the client's name is the client's.
import { t } from '@microquant/model/core/i18n/locale';
import type { OAuthScope } from '@microquant/contracts/account-oauth';
import type { ConsentView } from './consent.ts';

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, attributes: Record<string, string> = {}) => {
  const it = document.createElement(tag);
  if (text !== undefined) it.textContent = text;
  for (const [name, value] of Object.entries(attributes)) it.setAttribute(name, value);
  return it;
};

/** `message` in the chosen language, with `nodes` in place of its placeholders of their names. */
const tNodes = (message: string, nodes: Record<string, Node>): (Node | string)[] => {
  const markers = Object.fromEntries(Object.keys(nodes).map((name) => [name, `${name}`]));
  return t(message, markers)
    .split(/([^]*)/)
    .map((part, index) => (index % 2 === 0 ? part : nodes[part]!));
};

/** What the client may do, as the consent lists it: OAUTH_SCOPE_TEXT's, in the chosen language. */
const scopeText = (scope: OAuthScope): string => {
  switch (scope) {
    case 'dagboards.read':
      return t('See your dagboards');
    case 'dagboards.write':
      return t('Make, change and delete your dagboards, once you confirm each change');
    case 'bricks.read':
      return t('See your bricks');
  }
};

/** `input` in a label that shows `text` above it, so each field says what it takes, as a placeholder wouldn't once typed in. */
const labelled = (text: string, input: HTMLInputElement) => {
  const it = element('label', text);
  it.append(input);
  return it;
};

const paragraph = (...nodes: (Node | string)[]) => {
  const it = element('p');
  it.append(...nodes);
  return it;
};

/** The view in `root`, which it replaces the content of at each step; `base` is the app's home, for the link to make an account. */
export function consentView(root: HTMLElement, base: string, go: (url: string) => void): ConsentView {
  const show = (...nodes: Node[]) => root.replaceChildren(...nodes);
  // The email typed, which the form keeps when it's drawn again, such as after "Forgot password?"
  let typed = '';
  // The control that had the focus as the form turned busy, by its place among the form's
  // controls: drawing the form again replaces them, which drops the focus to the page, so the
  // control in its place takes it back, as a busy button does in the app. Only the sign-in form
  // drawn again has the same controls in the same places
  let held: number | undefined;
  let signingIn = false;
  const controls = () => [...root.querySelectorAll<HTMLElement>('button, input')];
  const focusedControl = () => {
    const index = controls().indexOf(document.activeElement as HTMLElement);
    return index < 0 ? undefined : index;
  };
  return {
    message(text, back) {
      signingIn = false;
      show(element('p', text, { id: 'status' }), ...(back === undefined ? [] : [paragraph(element('a', t('Back to the app'), { href: back }))]));
    },

    signIn(actions, problem, notice) {
      const focused = signingIn ? (held ?? focusedControl()) : undefined;
      held = undefined;
      signingIn = true;
      const google = element('button', t('Continue with Google'), { type: 'button' });
      google.addEventListener('click', () => actions.redirect('google'));
      const github = element('button', t('Continue with GitHub'), { type: 'button' });
      github.addEventListener('click', () => actions.redirect('github'));
      const email = element('input', undefined, { type: 'email', name: 'email', autocomplete: 'email', required: '' });
      email.value = typed;
      email.addEventListener('input', () => {
        typed = email.value;
      });
      const password = element('input', undefined, { type: 'password', name: 'password', autocomplete: 'current-password', required: '' });
      const form = element('form', undefined, { 'aria-label': t('Sign in with email') });
      form.append(labelled(t('Email'), email), labelled(t('Password'), password), element('button', t('Sign in with email'), { type: 'submit' }));
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        actions.email(email.value, password.value);
      });
      const forgot = element('button', t('Forgot password?'), { type: 'button', class: 'link' });
      forgot.addEventListener('click', () => actions.reset(email.value));
      const make = element('a', t('Make one in dagboard.ai'), { href: base, target: '_blank', rel: 'noopener' });
      const createText = tNodes('No account yet? {make}, then come back here.', { make });
      const create = paragraph(...createText);
      show(
        element('h1', t('Sign in to dagboard.ai')),
        ...(problem === undefined ? [] : [element('p', problem, { role: 'alert' })]),
        ...(problem !== undefined || notice === undefined ? [] : [element('p', notice, { role: 'status' })]),
        google,
        github,
        form,
        paragraph(forgot),
        create,
      );
      if (focused !== undefined) controls()[focused]?.focus();
    },

    ask(asked, actions) {
      signingIn = false;
      const scopes = element('ul');
      for (const scope of asked.scopes) scopes.append(element('li', scopeText(scope)));
      const allow = element('button', t('Allow'), { type: 'button' });
      allow.addEventListener('click', actions.allow);
      const deny = element('button', t('Deny'), { type: 'button' });
      deny.addEventListener('click', actions.deny);
      const other = element('button', t('Use another account'), { type: 'button', class: 'link' });
      other.addEventListener('click', actions.switchAccount);
      show(
        element('h1', t('{client} wants to use your dagboard.ai account', { client: asked.client.name })),
        paragraph(t('Signed in as {email}.', { email: asked.email }), ' ', other),
        element('p', t('It will be able to:')),
        scopes,
        element('p', t('Then you go back to {host}. Allow it only if you trust {client}.', { host: asked.redirectHost, client: asked.client.name })),
        paragraph(allow, ' ', deny),
      );
    },

    busy() {
      held = focusedControl();
      for (const control of root.querySelectorAll('button, input')) (control as HTMLButtonElement | HTMLInputElement).disabled = true;
    },

    go,
  };
}
