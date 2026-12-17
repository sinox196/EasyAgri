export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <span className="grid size-9 place-items-center rounded-lg bg-emerald-700 text-sm font-bold text-white">EA</span>
      <span className="leading-tight">
        <span className="block text-base font-bold">EasyAgri</span>
        <span className="block text-xs text-muted-foreground">Zina Fresh</span>
      </span>
    </div>
  );
}
