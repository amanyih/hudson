import { Injectable, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Language } from '../shared/types/types.config';

const FILES: Record<Language, string> = {
  english: 'english_10k.json',
  amharic: 'amharic.json',
};

const PUNCTUATION = ['.', ',', '!', '?', ';', ':'];

export type TextOptions = {
  words: number;
  language: Language;
  punctuation: boolean;
  numbers: boolean;
};

/** Generates race text from the same word lists the practice mode uses. */
@Injectable()
export class RaceTextService implements OnModuleInit {
  private lists = new Map<Language, string[]>();

  onModuleInit() {
    for (const [language, file] of Object.entries(FILES)) {
      const raw = readFileSync(join(__dirname, 'words', file), 'utf8');
      const words = (JSON.parse(raw).words as string[])
        .map(w => w.trim())
        .filter(Boolean);
      this.lists.set(language as Language, words);
    }
  }

  generate(
    { words, language, punctuation, numbers }: TextOptions,
    random: () => number = Math.random,
  ): string {
    const pool = this.lists.get(language) ?? this.lists.get('english');
    return Array.from({ length: words }, () => {
      let word = pool[Math.floor(random() * pool.length)];
      if (numbers && random() < 0.15) {
        word = String(Math.floor(random() * 1000));
      }
      if (punctuation && random() < 0.2) {
        word += PUNCTUATION[Math.floor(random() * PUNCTUATION.length)];
      }
      return word;
    }).join(' ');
  }
}
