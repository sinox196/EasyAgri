export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <span className="grid size-9 place-items-center rounded-lg bg-violet-700 text-sm font-bold text-white">EC</span>
      <span className="leading-tight">
        <span className="block text-base font-bold">EasyCompta</span>
        <span className="block text-xs text-muted-foreground">Zina Fresh</span>
      </span>
    </div>
  );
}
