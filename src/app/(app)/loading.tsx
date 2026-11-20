export default function AppLoading() {
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            className="glass-strong h-28 animate-pulse rounded-2xl border"
          />
        ))}
      </div>
      <div className="glass-strong h-72 animate-pulse rounded-2xl border" />
    </div>
  );
}
