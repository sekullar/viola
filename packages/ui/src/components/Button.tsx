import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" };

export function Button({ variant = "primary", className = "", ...rest }: Props) {
  const look =
    variant === "primary"
      ? "bg-viola-primary text-viola-text"
      : "bg-viola-surface text-viola-text border border-viola-border";
  return (
    <button
      {...rest}
      className={`viola-press w-full rounded-viola-control py-[18px] text-base font-medium tracking-wide ${look} ${className}`}
    />
  );
}
