import { RaceTextService } from './race-text.service';

describe('RaceTextService', () => {
  const service = new RaceTextService();
  service.onModuleInit();

  it('generates the requested number of real words', () => {
    const words = service
      .generate({
        words: 50,
        language: 'english',
        punctuation: false,
        numbers: false,
      })
      .split(' ');
    expect(words).toHaveLength(50);
    expect(words.every(w => /^[a-z']+$/i.test(w))).toBe(true);
  });

  it('uses the Amharic list', () => {
    const text = service.generate({
      words: 10,
      language: 'amharic',
      punctuation: false,
      numbers: false,
    });
    expect(text).toMatch(/[ሀ-፿]/);
  });

  it('decorates with punctuation and numbers when asked', () => {
    let i = 0;
    const rigged = () => [0.5, 0.01, 0.5, 0.01, 0][i++ % 5];
    const text = service.generate(
      { words: 1, language: 'english', punctuation: true, numbers: true },
      rigged,
    );
    expect(text).toMatch(/^\d+[.,!?;:]$/);
  });
});
