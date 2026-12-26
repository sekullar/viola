/** Şarkı telefonda kayıtlı değil; çalınırsa bilgisayardan akıtılır. */
export function StreamBadge({ className = "" }: { className?: string }) {
  return (
    <span
      title="Telefonda kayıtlı değil, bilgisayardan akıtılır"
      className={`shrink-0 rounded-full bg-viola-primary/20 px-2 py-0.5 text-[10.5px] font-semibold leading-none text-[#e082f0] ${className}`}
    >
      Akış
    </span>
  );
}
