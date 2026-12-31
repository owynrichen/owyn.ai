// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { availableCommands, COMMANDS } from '../shared/command-registry';
import { HELP_MS, HelpCard } from './help-card';

let card: HelpCard;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.replaceChildren();
  card = new HelpCard();
});
afterEach(() => vi.useRealTimers());

const ids = availableCommands({ camera: true, vision: false, kiosk: false, eyeContact: true, scenes: true, mirror: true }).map((c) => c.id);
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('the help card', () => {
  it('lists just the commands given, by group, with example phrases, as a named dialog', () => {
    expect(card.open).toBe(false);
    card.show(ids);
    expect(card.root.getAttribute('role')).toBe('dialog');
    expect(document.getElementById(card.root.getAttribute('aria-labelledby')!)!.textContent).toBe('Things you can say');
    expect([...card.root.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Change my look', 'Change the scene', 'Party tricks', 'Camera and the site']);
    expect(card.root.querySelectorAll('li')).toHaveLength(ids.length);
    expect(card.root.textContent).toContain('"grow your hair" or "trim your hair"');
    expect(card.root.textContent).not.toContain('report a problem');
    card.show([COMMANDS[0]!.id]);
    expect(card.root.querySelectorAll('li')).toHaveLength(1);
  });

  it('goes away after a while, on a tap or Escape, and starts the time again while being read', () => {
    card.show(ids);
    vi.advanceTimersByTime(HELP_MS - 1);
    card.root.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(HELP_MS - 1);
    expect(card.open).toBe(true);
    vi.advanceTimersByTime(1);
    expect(card.open).toBe(false);
    card.show(ids);
    document.body.click();
    expect(card.open).toBe(false);
    card.show(ids);
    card.root.querySelector('button')!.click();
    expect(card.open).toBe(false);
    card.show(ids);
    const later = vi.fn();
    document.addEventListener('keydown', later);
    escape();
    expect(card.open).toBe(false);
    expect(later).not.toHaveBeenCalled();
    escape(); // nothing open: the key is left for the panel
    expect(later).toHaveBeenCalled();
    document.removeEventListener('keydown', later);
    card.hide();
  });

  it('takes focus only when opened by hand, and gives it back', () => {
    const button = document.body.appendChild(document.createElement('button'));
    button.focus();
    card.show(ids);
    expect(document.activeElement).toBe(button);
    card.hide();
    card.show(ids, true);
    expect(document.activeElement).toBe(card.root);
    escape();
    expect(document.activeElement).toBe(button);
  });
});
