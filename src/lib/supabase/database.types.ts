
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "achievements": {
                  Row: {
                    "code": string,"description": string,"description_he": string,"icon": string,"metric": string,"sort_order": number,"threshold": number,"title": string,"title_he": string,"xp_reward": number
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"description": string,"description_he": string,"icon": string,"metric": string,"sort_order"?: number,"threshold": number,"title": string,"title_he": string,"xp_reward"?: number
                  }
                  Update: {
                    "code"?: string,"description"?: string,"description_he"?: string,"icon"?: string,"metric"?: string,"sort_order"?: number,"threshold"?: number,"title"?: string,"title_he"?: string,"xp_reward"?: number
                  }
                  Relationships: [
                    
                  ]
                },"ai_usage": {
                  Row: {
                    "created_at": string,"error_message": string | null,"feature": string,"id": number,"input_tokens": number | null,"latency_ms": number | null,"model": string,"output_tokens": number | null,"quota_date": string,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error_message"?: string | null,"feature": string,"id"?: never,"input_tokens"?: number | null,"latency_ms"?: number | null,"model": string,"output_tokens"?: number | null,"quota_date"?: string,"status": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"error_message"?: string | null,"feature"?: string,"id"?: never,"input_tokens"?: number | null,"latency_ms"?: number | null,"model"?: string,"output_tokens"?: number | null,"quota_date"?: string,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"bookmarks": {
                  Row: {
                    "book_id": string,"created_at": string,"excerpt": string | null,"id": string,"label": string | null,"location": NonNullable<Json>,"progress": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"created_at"?: string,"excerpt"?: string | null,"id"?: string,"label"?: string | null,"location": NonNullable<Json>,"progress"?: number,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"created_at"?: string,"excerpt"?: string | null,"id"?: string,"label"?: string | null,"location"?: NonNullable<Json>,"progress"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookmarks_book_id_fkey"
      columns: ["book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"books": {
                  Row: {
                    "author": string | null,"completed_at": string | null,"cover_path": string | null,"created_at": string,"description": string | null,"file_size": number,"format": string,"id": string,"last_opened_at": string | null,"page_count": number | null,"section_count": number | null,"section_weights": Json | null,"storage_path": string,"text_status": string,"title": string,"toc": NonNullable<Json>,"total_chars": number | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author"?: string | null,"completed_at"?: string | null,"cover_path"?: string | null,"created_at"?: string,"description"?: string | null,"file_size": number,"format": string,"id"?: string,"last_opened_at"?: string | null,"page_count"?: number | null,"section_count"?: number | null,"section_weights"?: Json | null,"storage_path": string,"text_status"?: string,"title": string,"toc"?: NonNullable<Json>,"total_chars"?: number | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "author"?: string | null,"completed_at"?: string | null,"cover_path"?: string | null,"created_at"?: string,"description"?: string | null,"file_size"?: number,"format"?: string,"id"?: string,"last_opened_at"?: string | null,"page_count"?: number | null,"section_count"?: number | null,"section_weights"?: Json | null,"storage_path"?: string,"text_status"?: string,"title"?: string,"toc"?: NonNullable<Json>,"total_chars"?: number | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"conversation_messages": {
                  Row: {
                    "content": string,"conversation_id": string,"corrections": Json | null,"created_at": string,"id": string,"role": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content": string,"conversation_id": string,"corrections"?: Json | null,"created_at"?: string,"id"?: string,"role": string,"user_id": string
                  }
                  Update: {
                    "content"?: string,"conversation_id"?: string,"corrections"?: Json | null,"created_at"?: string,"id"?: string,"role"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_messages_conversation_id_fkey"
      columns: ["conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_sessions": {
                  Row: {
                    "corrections": Json | null,"created_at": string,"duration_seconds": number,"id": string,"mode": string,"scenario": string,"session_date": string,"transcript": NonNullable<Json>,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "corrections"?: Json | null,"created_at"?: string,"duration_seconds"?: number,"id"?: string,"mode"?: string,"scenario": string,"session_date"?: string,"transcript"?: NonNullable<Json>,"user_id"?: string
                  }
                  Update: {
                    "corrections"?: Json | null,"created_at"?: string,"duration_seconds"?: number,"id"?: string,"mode"?: string,"scenario"?: string,"session_date"?: string,"transcript"?: NonNullable<Json>,"user_id"?: string
                  }
                  Relationships: [

                  ]
                },"conversations": {
                  Row: {
                    "book_id": string | null,"corrections_enabled": boolean,"created_at": string,"id": string,"title": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id"?: string | null,"corrections_enabled"?: boolean,"created_at"?: string,"id"?: string,"title"?: string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string | null,"corrections_enabled"?: boolean,"created_at"?: string,"id"?: string,"title"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversations_book_id_fkey"
      columns: ["book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"daily_activity": {
                  Row: {
                    "activity_date": string,"all_goals_completed": boolean,"comprehension": number,"exercises": number,"exercises_correct": number,"goals_completed": number,"new_words": number,"pages_read": number,"reading_seconds": number,"reviews": number,"reviews_correct": number,"translations": number,"updated_at": string,"user_id": string,"words_mastered": number,"words_read": number,"xp_earned": number
                  }
                  ComputedFields: never
                  Insert: {
                    "activity_date": string,"all_goals_completed"?: boolean,"comprehension"?: number,"exercises"?: number,"exercises_correct"?: number,"goals_completed"?: number,"new_words"?: number,"pages_read"?: number,"reading_seconds"?: number,"reviews"?: number,"reviews_correct"?: number,"translations"?: number,"updated_at"?: string,"user_id": string,"words_mastered"?: number,"words_read"?: number,"xp_earned"?: number
                  }
                  Update: {
                    "activity_date"?: string,"all_goals_completed"?: boolean,"comprehension"?: number,"exercises"?: number,"exercises_correct"?: number,"goals_completed"?: number,"new_words"?: number,"pages_read"?: number,"reading_seconds"?: number,"reviews"?: number,"reviews_correct"?: number,"translations"?: number,"updated_at"?: string,"user_id"?: string,"words_mastered"?: number,"words_read"?: number,"xp_earned"?: number
                  }
                  Relationships: [
                    
                  ]
                },"daily_goals": {
                  Row: {
                    "created_at": string,"goal_type": string,"id": string,"is_active": boolean,"sort_order": number,"target": number,"user_id": string,"xp_reward": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"goal_type": string,"id"?: string,"is_active"?: boolean,"sort_order"?: number,"target": number,"user_id": string,"xp_reward": number
                  }
                  Update: {
                    "created_at"?: string,"goal_type"?: string,"id"?: string,"is_active"?: boolean,"sort_order"?: number,"target"?: number,"user_id"?: string,"xp_reward"?: number
                  }
                  Relationships: [
                    
                  ]
                },"daily_sessions": {
                  Row: {
                    "book_id": string | null,"book_title": string | null,"created_at": string,"end_loc": NonNullable<Json>,"id": string,"marks": NonNullable<Json>,"phrases": Json | null,"practice": Json | null,"seq": number,"session_date": string,"start_loc": NonNullable<Json>,"status": string,"summary_he": string | null,"translations": NonNullable<Json>,"updated_at": string,"user_id": string,"word_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id"?: string | null,"book_title"?: string | null,"created_at"?: string,"end_loc": NonNullable<Json>,"id"?: string,"marks"?: NonNullable<Json>,"phrases"?: Json | null,"practice"?: Json | null,"seq"?: number,"session_date": string,"start_loc": NonNullable<Json>,"status"?: string,"summary_he"?: string | null,"translations"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"word_count"?: number
                  }
                  Update: {
                    "book_id"?: string | null,"book_title"?: string | null,"created_at"?: string,"end_loc"?: NonNullable<Json>,"id"?: string,"marks"?: NonNullable<Json>,"phrases"?: Json | null,"practice"?: Json | null,"seq"?: number,"session_date"?: string,"start_loc"?: NonNullable<Json>,"status"?: string,"summary_he"?: string | null,"translations"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"word_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "daily_sessions_book_id_fkey"
      columns: ["book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"exercise_attempts": {
                  Row: {
                    "answer": string,"created_at": string,"evaluated_by": string,"exercise_id": string,"exercise_type": string,"feedback": NonNullable<Json>,"id": string,"is_correct": boolean,"local_date": string,"score": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "answer": string,"created_at"?: string,"evaluated_by": string,"exercise_id": string,"exercise_type": string,"feedback"?: NonNullable<Json>,"id"?: string,"is_correct": boolean,"local_date": string,"score": number,"user_id": string
                  }
                  Update: {
                    "answer"?: string,"created_at"?: string,"evaluated_by"?: string,"exercise_id"?: string,"exercise_type"?: string,"feedback"?: NonNullable<Json>,"id"?: string,"is_correct"?: boolean,"local_date"?: string,"score"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exercise_attempts_exercise_id_fkey"
      columns: ["exercise_id"]
isOneToOne: false
      referencedRelation: "exercises"
      referencedColumns: ["id"]
    }
                  ]
                },"exercises": {
                  Row: {
                    "batch_id": string | null,"created_at": string,"daily_session_id": string | null,"difficulty": number,"id": string,"last_served_at": string | null,"model": string | null,"prompt": NonNullable<Json>,"solution": NonNullable<Json>,"source_book_id": string | null,"source_progress": number | null,"target_skills": (string)[],"times_served": number,"type": string,"user_id": string,"vocabulary_ids": (string)[]
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id"?: string | null,"created_at"?: string,"daily_session_id"?: string | null,"difficulty": number,"id"?: string,"last_served_at"?: string | null,"model"?: string | null,"prompt": NonNullable<Json>,"solution"?: NonNullable<Json>,"source_book_id"?: string | null,"source_progress"?: number | null,"target_skills"?: (string)[],"times_served"?: number,"type": string,"user_id": string,"vocabulary_ids"?: (string)[]
                  }
                  Update: {
                    "batch_id"?: string | null,"created_at"?: string,"daily_session_id"?: string | null,"difficulty"?: number,"id"?: string,"last_served_at"?: string | null,"model"?: string | null,"prompt"?: NonNullable<Json>,"solution"?: NonNullable<Json>,"source_book_id"?: string | null,"source_progress"?: number | null,"target_skills"?: (string)[],"times_served"?: number,"type"?: string,"user_id"?: string,"vocabulary_ids"?: (string)[]
                  }
                  Relationships: [
                    {
      foreignKeyName: "exercises_daily_session_id_fkey"
      columns: ["daily_session_id"]
isOneToOne: false
      referencedRelation: "daily_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "exercises_source_book_id_fkey"
      columns: ["source_book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string | null,"estimated_level": number,"id": string,"total_xp": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string | null,"estimated_level"?: number,"id": string,"total_xp"?: number,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string | null,"estimated_level"?: number,"id"?: string,"total_xp"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reading_positions": {
                  Row: {
                    "book_id": string,"device_id": string | null,"location": NonNullable<Json>,"mode": string,"progress": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id": string,"device_id"?: string | null,"location"?: NonNullable<Json>,"mode"?: string,"progress"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "book_id"?: string,"device_id"?: string | null,"location"?: NonNullable<Json>,"mode"?: string,"progress"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reading_positions_book_id_fkey"
      columns: ["book_id"]
isOneToOne: true
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"reading_sessions": {
                  Row: {
                    "active_seconds": number,"book_id": string,"end_progress": number | null,"id": string,"last_heartbeat_at": string,"local_date": string,"pages_read": number,"start_progress": number | null,"started_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_seconds"?: number,"book_id": string,"end_progress"?: number | null,"id": string,"last_heartbeat_at"?: string,"local_date": string,"pages_read"?: number,"start_progress"?: number | null,"started_at"?: string,"user_id": string
                  }
                  Update: {
                    "active_seconds"?: number,"book_id"?: string,"end_progress"?: number | null,"id"?: string,"last_heartbeat_at"?: string,"local_date"?: string,"pages_read"?: number,"start_progress"?: number | null,"started_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reading_sessions_book_id_fkey"
      columns: ["book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"sentence_pair_dismissals": {
                  Row: {
                    "attempt_id": string,"created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_id": string,"created_at"?: string,"user_id"?: string
                  }
                  Update: {
                    "attempt_id"?: string,"created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sentence_pair_dismissals_attempt_id_fkey"
      columns: ["attempt_id"]
isOneToOne: false
      referencedRelation: "exercise_attempts"
      referencedColumns: ["id"]
    }
                  ]
                },"skill_levels": {
                  Row: {
                    "attempts": number,"correct": number,"level": number,"skill": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"correct"?: number,"level"?: number,"skill": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "attempts"?: number,"correct"?: number,"level"?: number,"skill"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"translation_cache": {
                  Row: {
                    "cache_key": string,"context_sentence": string,"created_at": string,"hit_count": number,"id": string,"last_used_at": string,"model": string,"response": NonNullable<Json>,"selection": string,"selection_normalized": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cache_key": string,"context_sentence": string,"created_at"?: string,"hit_count"?: number,"id"?: string,"last_used_at"?: string,"model": string,"response": NonNullable<Json>,"selection": string,"selection_normalized": string,"user_id": string
                  }
                  Update: {
                    "cache_key"?: string,"context_sentence"?: string,"created_at"?: string,"hit_count"?: number,"id"?: string,"last_used_at"?: string,"model"?: string,"response"?: NonNullable<Json>,"selection"?: string,"selection_normalized"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_achievements": {
                  Row: {
                    "achievement_code": string,"unlocked_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "achievement_code": string,"unlocked_at"?: string,"user_id": string
                  }
                  Update: {
                    "achievement_code"?: string,"unlocked_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_achievements_achievement_code_fkey"
      columns: ["achievement_code"]
isOneToOne: false
      referencedRelation: "achievements"
      referencedColumns: ["code"]
    }
                  ]
                },"user_mistakes": {
                  Row: {
                    "attempt_id": string | null,"category": string,"correct_text": string | null,"created_at": string,"description": string,"id": string,"user_id": string,"wrong_text": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_id"?: string | null,"category": string,"correct_text"?: string | null,"created_at"?: string,"description": string,"id"?: string,"user_id": string,"wrong_text"?: string | null
                  }
                  Update: {
                    "attempt_id"?: string | null,"category"?: string,"correct_text"?: string | null,"created_at"?: string,"description"?: string,"id"?: string,"user_id"?: string,"wrong_text"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_mistakes_attempt_id_fkey"
      columns: ["attempt_id"]
isOneToOne: false
      referencedRelation: "exercise_attempts"
      referencedColumns: ["id"]
    }
                  ]
                },"user_settings": {
                  Row: {
                    "ai_daily_limit": number,"chat_corrections": boolean,"daily_book_id": string | null,"new_cards_per_day": number,"reader_font_family": string,"reader_font_size": number,"reader_line_height": number,"reader_theme": string,"theme": string,"timezone": string,"ui_language": string,"updated_at": string,"user_id": string,"weekly_new_words_goal": number,"weekly_reading_minutes_goal": number,"weekly_xp_goal": number
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_daily_limit"?: number,"chat_corrections"?: boolean,"daily_book_id"?: string | null,"new_cards_per_day"?: number,"reader_font_family"?: string,"reader_font_size"?: number,"reader_line_height"?: number,"reader_theme"?: string,"theme"?: string,"timezone"?: string,"ui_language"?: string,"updated_at"?: string,"user_id": string,"weekly_new_words_goal"?: number,"weekly_reading_minutes_goal"?: number,"weekly_xp_goal"?: number
                  }
                  Update: {
                    "ai_daily_limit"?: number,"chat_corrections"?: boolean,"daily_book_id"?: string | null,"new_cards_per_day"?: number,"reader_font_family"?: string,"reader_font_size"?: number,"reader_line_height"?: number,"reader_theme"?: string,"theme"?: string,"timezone"?: string,"ui_language"?: string,"updated_at"?: string,"user_id"?: string,"weekly_new_words_goal"?: number,"weekly_reading_minutes_goal"?: number,"weekly_xp_goal"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_settings_daily_book_id_fkey"
      columns: ["daily_book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"vocabulary": {
                  Row: {
                    "created_at": string,"definition_en": string | null,"examples": NonNullable<Json>,"forms": (string)[],"id": string,"ipa": string | null,"is_phrase": boolean,"lemma": string,"mastered_at": string | null,"mastery_level": number,"notes": string | null,"part_of_speech": string | null,"skip_practice": boolean,"source_book_id": string | null,"source_chapter": string | null,"source_sentence": string | null,"status": string,"translation_he": string,"updated_at": string,"user_id": string,"word": string,"word_family": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"definition_en"?: string | null,"examples"?: NonNullable<Json>,"forms"?: (string)[],"id"?: string,"ipa"?: string | null,"is_phrase"?: boolean,"lemma": string,"mastered_at"?: string | null,"mastery_level"?: number,"notes"?: string | null,"part_of_speech"?: string | null,"skip_practice"?: boolean,"source_book_id"?: string | null,"source_chapter"?: string | null,"source_sentence"?: string | null,"status"?: string,"translation_he": string,"updated_at"?: string,"user_id": string,"word": string,"word_family"?: NonNullable<Json>
                  }
                  Update: {
                    "created_at"?: string,"definition_en"?: string | null,"examples"?: NonNullable<Json>,"forms"?: (string)[],"id"?: string,"ipa"?: string | null,"is_phrase"?: boolean,"lemma"?: string,"mastered_at"?: string | null,"mastery_level"?: number,"notes"?: string | null,"part_of_speech"?: string | null,"skip_practice"?: boolean,"source_book_id"?: string | null,"source_chapter"?: string | null,"source_sentence"?: string | null,"status"?: string,"translation_he"?: string,"updated_at"?: string,"user_id"?: string,"word"?: string,"word_family"?: NonNullable<Json>
                  }
                  Relationships: [
                    {
      foreignKeyName: "vocabulary_source_book_id_fkey"
      columns: ["source_book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    }
                  ]
                },"vocabulary_cards": {
                  Row: {
                    "created_at": string,"difficulty": number,"direction": string,"due": string,"elapsed_days": number,"id": string,"lapses": number,"last_review": string | null,"learning_steps": number,"reps": number,"scheduled_days": number,"stability": number,"state": number,"user_id": string,"vocabulary_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"difficulty"?: number,"direction": string,"due"?: string,"elapsed_days"?: number,"id"?: string,"lapses"?: number,"last_review"?: string | null,"learning_steps"?: number,"reps"?: number,"scheduled_days"?: number,"stability"?: number,"state"?: number,"user_id": string,"vocabulary_id": string
                  }
                  Update: {
                    "created_at"?: string,"difficulty"?: number,"direction"?: string,"due"?: string,"elapsed_days"?: number,"id"?: string,"lapses"?: number,"last_review"?: string | null,"learning_steps"?: number,"reps"?: number,"scheduled_days"?: number,"stability"?: number,"state"?: number,"user_id"?: string,"vocabulary_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vocabulary_cards_vocabulary_id_fkey"
      columns: ["vocabulary_id"]
isOneToOne: false
      referencedRelation: "vocabulary"
      referencedColumns: ["id"]
    }
                  ]
                },"vocabulary_occurrences": {
                  Row: {
                    "book_id": string | null,"chapter_label": string | null,"created_at": string,"id": string,"location": Json | null,"sentence": string,"surface": string,"user_id": string,"vocabulary_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book_id"?: string | null,"chapter_label"?: string | null,"created_at"?: string,"id"?: string,"location"?: Json | null,"sentence": string,"surface": string,"user_id": string,"vocabulary_id": string
                  }
                  Update: {
                    "book_id"?: string | null,"chapter_label"?: string | null,"created_at"?: string,"id"?: string,"location"?: Json | null,"sentence"?: string,"surface"?: string,"user_id"?: string,"vocabulary_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vocabulary_occurrences_book_id_fkey"
      columns: ["book_id"]
isOneToOne: false
      referencedRelation: "books"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vocabulary_occurrences_vocabulary_id_fkey"
      columns: ["vocabulary_id"]
isOneToOne: false
      referencedRelation: "vocabulary"
      referencedColumns: ["id"]
    }
                  ]
                },"vocabulary_reviews": {
                  Row: {
                    "card_id": string,"difficulty_after": number,"duration_ms": number | null,"id": string,"local_date": string,"rating": number,"reviewed_at": string,"scheduled_days": number,"stability_after": number,"state_before": number,"user_id": string,"vocabulary_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "card_id": string,"difficulty_after": number,"duration_ms"?: number | null,"id"?: string,"local_date": string,"rating": number,"reviewed_at"?: string,"scheduled_days": number,"stability_after": number,"state_before": number,"user_id": string,"vocabulary_id": string
                  }
                  Update: {
                    "card_id"?: string,"difficulty_after"?: number,"duration_ms"?: number | null,"id"?: string,"local_date"?: string,"rating"?: number,"reviewed_at"?: string,"scheduled_days"?: number,"stability_after"?: number,"state_before"?: number,"user_id"?: string,"vocabulary_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vocabulary_reviews_card_id_fkey"
      columns: ["card_id"]
isOneToOne: false
      referencedRelation: "vocabulary_cards"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vocabulary_reviews_vocabulary_id_fkey"
      columns: ["vocabulary_id"]
isOneToOne: false
      referencedRelation: "vocabulary"
      referencedColumns: ["id"]
    }
                  ]
                },"xp_events": {
                  Row: {
                    "amount": number,"created_at": string,"id": number,"local_date": string,"metadata": NonNullable<Json>,"source": string,"source_key": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"created_at"?: string,"id"?: never,"local_date": string,"metadata"?: NonNullable<Json>,"source": string,"source_key": string,"user_id": string
                  }
                  Update: {
                    "amount"?: number,"created_at"?: string,"id"?: never,"local_date"?: string,"metadata"?: NonNullable<Json>,"source"?: string,"source_key"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "award_xp":
{ Args: { "p_amount": number,"p_key": string,"p_metadata"?: Json,"p_source": string,"p_user": string }; Returns: number
                           },
"bump_activity":
{ Args: { "p_comprehension"?: number,"p_exercises"?: number,"p_exercises_correct"?: number,"p_new_words"?: number,"p_pages"?: number,"p_reading_seconds"?: number,"p_reviews"?: number,"p_reviews_correct"?: number,"p_translations"?: number,"p_user": string,"p_words_mastered"?: number }; Returns: undefined
                           },
"check_achievements":
{ Args: { "p_user": string }; Returns: undefined
                           },
"evaluate_daily_goals":
{ Args: { "p_user": string }; Returns: undefined
                           },
"get_daily_state":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_dashboard":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_stats":
{ Args: { "p_days"?: number }; Returns: Json
                           },
"get_streaks":
{ Args: { "p_user": string }; Returns: {
              "current_streak": number,"longest_streak": number
            }[]
                           },
"level_for_xp":
{ Args: { "p_xp": number }; Returns: number
                           },
"rate_exercise_difficulty":
{ Args: { "p_exercise_id": string,"p_rating": string }; Returns: number
                           },
"reading_heartbeat":
{ Args: { "p_active_seconds": number,"p_book_id": string,"p_pages": number,"p_progress": number,"p_session_id": string }; Returns: Json
                           },
"record_review":
{ Args: { "p_card_id": string,"p_difficulty": number,"p_due": string,"p_duration_ms"?: number,"p_elapsed_days": number,"p_lapses": number,"p_learning_steps": number,"p_rating": number,"p_reps": number,"p_scheduled_days": number,"p_stability": number,"p_state": number }; Returns: Json
                           },
"record_words_read":
{ Args: { "p_book_id": string,"p_words": number }; Returns: Json
                           },
"refresh_vocabulary_status":
{ Args: { "p_vocabulary_id": string }; Returns: string
                           },
"user_local_date":
{ Args: { "p_at"?: string,"p_user": string }; Returns: string
                           },
"user_timezone":
{ Args: { "p_user": string }; Returns: string
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
