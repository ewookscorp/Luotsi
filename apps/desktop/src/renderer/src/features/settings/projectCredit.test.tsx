// Luotsi project identity must be visible alongside retained notices.
import { it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from '@appubot/chat-core';
import { ProjectCredit } from './CreditsDialog';

it('shows Luotsi version, maintainer and project links in Finnish and English',()=>{
  try {
    for(const code of ['fi','en'] as const) {
      setLocale(code);
      const html=renderToStaticMarkup(<ProjectCredit version="1.2.3" />);
      expect(html).toContain(code==='fi' ? 'Luotsi on tekoälyavustaja tietokoneelle.' : 'Luotsi is a desktop AI assistant.');
      expect(html).not.toMatch(/Suomessa|in Finland/i);
      expect(html).toContain(code==='fi' ? 'Sami T ja muut tekijät' : 'Sami T and contributors');
      for(const text of ['Luotsi','ewooks','1.2.3','luotsi.org','Apache 2.0',code==='fi'?'Lähdekoodi':'Source code'])
        expect(html).toContain(text);
    }
  } finally {setLocale('en');}
});
