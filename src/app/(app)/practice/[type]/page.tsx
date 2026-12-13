import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { EXERCISE_TYPES, type ExerciseType } from "@/lib/ai/schemas";
import { ExerciseRunner } from "@/components/practice/exercise-runner";

export const metadata: Metadata = { title: "Practice" };

export default async function ExercisePage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  if (!(EXERCISE_TYPES as readonly string[]).includes(type)) notFound();
  return <ExerciseRunner type={type as ExerciseType} />;
}
