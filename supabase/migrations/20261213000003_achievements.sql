-- Achievement catalogue (global, read-only for users).
insert into public.achievements (code, title, title_he, description, description_he, icon, metric, threshold, xp_reward, sort_order) values
  ('first_book', 'Bookworm', 'תולעת ספרים', 'Add your first book to the library.', 'הוסף את הספר הראשון לספרייה.', 'book-plus', 'books_uploaded', 1, 10, 1),
  ('first_word', 'First Word', 'מילה ראשונה', 'Save your first vocabulary word.', 'שמור את המילה הראשונה שלך.', 'sparkles', 'words_saved', 1, 10, 2),
  ('words_50', 'Collector', 'אספן מילים', 'Save 50 vocabulary words.', 'שמור 50 מילים.', 'library', 'words_saved', 50, 30, 3),
  ('words_250', 'Word Hoarder', 'אוצר מילים', 'Save 250 vocabulary words.', 'שמור 250 מילים.', 'gem', 'words_saved', 250, 75, 4),
  ('mastered_10', 'It Sticks', 'זה נדבק', 'Master 10 words through spaced repetition.', 'שלוט ב-10 מילים בחזרה מרווחת.', 'brain', 'words_mastered', 10, 40, 5),
  ('mastered_100', 'Long-Term Memory', 'זיכרון ארוך טווח', 'Master 100 words.', 'שלוט ב-100 מילים.', 'crown', 'words_mastered', 100, 150, 6),
  ('reviews_100', 'Diligent', 'חרוץ', 'Complete 100 flashcard reviews.', 'השלם 100 חזרות בכרטיסיות.', 'layers', 'reviews_done', 100, 30, 7),
  ('reading_60', 'Hour of Reading', 'שעת קריאה', 'Read actively for 60 minutes in total.', 'קרא באופן פעיל 60 דקות בסך הכול.', 'clock', 'reading_minutes', 60, 30, 8),
  ('reading_600', 'Devoted Reader', 'קורא מסור', 'Read actively for 10 hours in total.', 'קרא באופן פעיל 10 שעות בסך הכול.', 'book-open', 'reading_minutes', 600, 100, 9),
  ('book_done', 'The End', 'הסוף', 'Finish reading a book.', 'סיים לקרוא ספר.', 'flag', 'books_completed', 1, 50, 10),
  ('exercises_10', 'Practice Makes Progress', 'תרגול מביא התקדמות', 'Complete 10 exercises.', 'השלם 10 תרגילים.', 'pencil', 'exercises_done', 10, 20, 11),
  ('exercises_100', 'Practice Machine', 'מכונת תרגול', 'Complete 100 exercises.', 'השלם 100 תרגילים.', 'dumbbell', 'exercises_done', 100, 100, 12),
  ('perfect_5', 'Flawless', 'ללא רבב', 'Score 100 on five exercises.', 'קבל ציון 100 בחמישה תרגילים.', 'target', 'perfect_scores', 5, 30, 13),
  ('streak_3', 'On a Roll', 'ברצף', 'Keep a 3-day learning streak.', 'שמור על רצף למידה של 3 ימים.', 'flame', 'streak', 3, 15, 14),
  ('streak_7', 'Week Warrior', 'לוחם שבועי', 'Keep a 7-day learning streak.', 'שמור על רצף למידה של 7 ימים.', 'flame', 'streak', 7, 40, 15),
  ('streak_30', 'Unstoppable', 'בלתי ניתן לעצירה', 'Keep a 30-day learning streak.', 'שמור על רצף למידה של 30 ימים.', 'flame', 'streak', 30, 150, 16),
  ('challenge_1', 'Challenge Accepted', 'האתגר התקבל', 'Complete every daily goal in one day.', 'השלם את כל היעדים היומיים ביום אחד.', 'trophy', 'full_challenge_days', 1, 20, 17),
  ('challenge_7', 'Consistency', 'עקביות', 'Complete the full daily challenge on 7 days.', 'השלם את האתגר היומי המלא ב-7 ימים.', 'trophy', 'full_challenge_days', 7, 70, 18),
  ('level_5', 'Level 5', 'רמה 5', 'Reach level 5.', 'הגע לרמה 5.', 'star', 'level', 5, 0, 19),
  ('level_10', 'Level 10', 'רמה 10', 'Reach level 10.', 'הגע לרמה 10.', 'star', 'level', 10, 0, 20)
on conflict (code) do update set
  title = excluded.title, title_he = excluded.title_he, description = excluded.description,
  description_he = excluded.description_he, icon = excluded.icon, metric = excluded.metric,
  threshold = excluded.threshold, xp_reward = excluded.xp_reward, sort_order = excluded.sort_order;
