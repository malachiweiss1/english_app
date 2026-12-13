import { BookOpen, BookPlus, Brain, Clock, Crown, Dumbbell, Flag, Flame, Gem, Layers, Library, Pencil, Sparkles, Star, Target, Trophy, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  "book-open": BookOpen, "book-plus": BookPlus, brain: Brain, clock: Clock, crown: Crown, dumbbell: Dumbbell,
  flag: Flag, flame: Flame, gem: Gem, layers: Layers, library: Library, pencil: Pencil, sparkles: Sparkles,
  star: Star, target: Target, trophy: Trophy,
};

export function AchievementIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Trophy;
  return <Icon className={className} aria-hidden="true" />;
}
