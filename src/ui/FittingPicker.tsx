import { useEffect, useId, useRef, useState } from 'react';
import { FITTINGS } from '../core/fittings';
import type { FittingDef } from '../core/types';

interface Props {
  value: string;
  items?: FittingDef[];
  label: string;
  name: (id: string) => string;
  onChange: (id: string) => void;
}

/** Drop-down list of fitting types, each with a small drawing of its shape. */
export function FittingPicker({ value, items = FITTINGS, label, name, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(() => Math.max(0, items.findIndex((f) => f.id === value)));
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const show = () => {
    setActive(Math.max(0, items.findIndex((f) => f.id === value)));
    setOpen(true);
  };
  const choose = (i: number) => {
    if (items[i]) onChange(items[i].id);
    setOpen(false);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    const last = items.length - 1;
    if (e.key === 'ArrowDown') setActive((i) => Math.min(last, i + 1));
    else if (e.key === 'ArrowUp') setActive((i) => Math.max(0, i - 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(last);
    else if (e.key === 'Enter' || e.key === ' ') choose(active);
    else if (e.key === 'Escape' || e.key === 'Tab') {
      setOpen(false);
      return;
    } else return;
    e.preventDefault();
  };

  return (
    <div className="picker" ref={box}>
      <button
        type="button"
        className="picker-button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKey}
      >
        <span>{name(value)}</span>
        <svg className="chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d={open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
        </svg>
      </button>
      {open && (
        <ul className="picker-list" role="listbox" id={listId} ref={list} aria-label={label}>
          {items.map((f, i) => (
            <li
              key={f.id}
              id={`${listId}-${i}`}
              data-index={i}
              role="option"
              aria-selected={f.id === value}
              className={`${i === active ? 'active' : ''} ${f.id === value ? 'current' : ''}`}
              onPointerEnter={() => setActive(i)}
              onClick={() => choose(i)}
            >
              <span>{name(f.id)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
