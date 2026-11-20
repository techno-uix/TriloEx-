import { cn } from "@/lib/utils";

export function Card({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <section className={cn("glass-strong card-hover rounded-lg p-5", className)}>{children}</section>;
}
