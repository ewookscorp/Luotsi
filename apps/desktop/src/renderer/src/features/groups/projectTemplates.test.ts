// Added for Luotsi on 2027-01-01: project template suggestion checks.
import { describe, expect, it } from 'vitest';
import { projectTemplateInstructionsFi, projectTemplates, suggestProjectName, suggestProjectTemplate } from './projectTemplates';

describe('project templates', () => {
  it('suggests a relevant starting point from Finnish or English descriptions', () => {
    expect(suggestProjectTemplate('Tarvitsemme markkinointitiimin uuden kampanjan suunnitteluun')).toBe('marketing');
    expect(suggestProjectTemplate('Research and compare alternatives')).toBe('research');
    expect(suggestProjectTemplate('Asiakaspalvelun pyyntöjen käsittely')).toBe('support');
    expect(suggestProjectTemplate('Kehitämme uutta tuotetta')).toBe('product');
    expect(suggestProjectTemplate('Järjestä yhteinen projekti')).toBe('custom');
  });

  it('has a Finnish instruction for every visible starter role', () => {
    for (const template of projectTemplates) {
      expect(projectTemplateInstructionsFi[template.id]).toHaveLength(template.roles.length);
      expect(template.roles.length).toBeGreaterThan(0);
    }
  });

  it('derives an editable short name from the first sentence', () => {
    expect(suggestProjectName('Tutki asiakkaiden tarpeita. Laadi yhteenveto.')).toBe('Tutki asiakkaiden tarpeita');
    expect(suggestProjectName('')).toBe('');
    expect(suggestProjectName('A'.repeat(90)).length).toBeLessThanOrEqual(72);
  });
});
