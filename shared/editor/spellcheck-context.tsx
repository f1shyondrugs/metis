"use client";
import { createContext } from "react";
import type { NotesSpellcheckChoice } from "@/shared/editor/notes-spellcheck";
export const NotesSpellcheckContext = createContext<NotesSpellcheckChoice>("auto");
