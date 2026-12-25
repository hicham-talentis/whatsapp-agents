import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react';

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="text" className="input" {...props} />;
}

export function FileInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="file" className="file" {...props} />;
}

export function Select({
  options,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  return (
    <select className="select" {...rest}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
