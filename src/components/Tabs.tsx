import { useId, type ReactNode } from "react";

/** Arrow/Home/End navigation with one tabbable tab and a labelled panel. */
export default function Tabs<T extends string>({ label, items, value, onChange, children, className = "seg" }: {
  label: string; items: { id: T; label: string }[]; value: T; onChange: (id: T) => void; children: ReactNode; className?: string;
}) {
  const id = useId();
  return <>
    <div className={className} role="tablist" aria-label={label}>
      {items.map((item, index) => <button key={item.id} id={`${id}-tab-${item.id}`} type="button" role="tab" tabIndex={value === item.id ? 0 : -1} aria-selected={value === item.id} aria-controls={`${id}-panel-${item.id}`} onClick={() => onChange(item.id)} onKeyDown={event => {
        let next = index;
        if (event.key === "ArrowRight") next = (index + 1) % items.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = items.length - 1;
        else return;
        event.preventDefault();
        onChange(items[next].id);
        document.getElementById(`${id}-tab-${items[next].id}`)?.focus();
      }}>{item.label}</button>)}
    </div>
    {items.map(item => <div key={item.id} role="tabpanel" id={`${id}-panel-${item.id}`} aria-labelledby={`${id}-tab-${item.id}`} hidden={item.id !== value} tabIndex={0} className="tab-panel stack">{item.id === value ? children : null}</div>)}
  </>;
}
