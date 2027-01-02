// Added for Luotsi on 2027-01-01: local project templates and description-based suggestions.
export type ProjectTemplateId = 'marketing' | 'research' | 'support' | 'product' | 'custom';
export type ProjectRole = { name: string; fiName: string; job: string; fiJob: string; instructions: string };

export const projectTemplates: { id: ProjectTemplateId; en: string; fi: string; keywords: string[]; roles: ProjectRole[] }[] = [
  { id: 'marketing', en: 'Marketing', fi: 'Markkinointi', keywords: ['market', 'markkin', 'campaign', 'kampanj', 'seo', 'content', 'sisältö', 'growth', 'kasvu'], roles: [
    { name: 'Coordinator', fiName: 'Koordinaattori', job: 'Plans work and delegates to the team', fiJob: 'Suunnittelee ja jakaa työt', instructions: 'Coordinate the project. Clarify goals, delegate focused work to team members, and summarize decisions. Ask before publishing or contacting anyone.' },
    { name: 'Writer', fiName: 'Sisällöntuottaja', job: 'Drafts clear marketing content', fiJob: 'Laatii markkinointisisältöjä', instructions: 'Draft clear content for the project goal. Identify audience and channel. Share drafts with the team. Do not publish without approval.' },
    { name: 'Analyst', fiName: 'Analyytikko', job: 'Researches audience and measures results', fiJob: 'Tutkii yleisöä ja mittaa tuloksia', instructions: 'Research audience needs and relevant evidence. Explain uncertainty and propose measurable indicators. Do not invent results.' },
  ] },
  { id: 'research', en: 'Research', fi: 'Tutkimus', keywords: ['research', 'tutki', 'selvit', 'analy', 'compare', 'vertai', 'report', 'raport'], roles: [
    { name: 'Research lead', fiName: 'Tutkimusvastaava', job: 'Frames questions and combines findings', fiJob: 'Määrittää kysymykset ja kokoaa havainnot', instructions: 'Define research questions, coordinate the team, and combine findings. Distinguish evidence from assumptions.' },
    { name: 'Researcher', fiName: 'Tutkija', job: 'Finds and evaluates sources', fiJob: 'Etsii ja arvioi lähteet', instructions: 'Collect relevant evidence using available tools. Record sources and dates. Note gaps and conflicting evidence.' },
    { name: 'Reviewer', fiName: 'Arvioija', job: 'Checks claims and limitations', fiJob: 'Tarkistaa väitteet ja rajaukset', instructions: 'Review the research for unsupported claims, missing context, and practical limitations. Give actionable feedback.' },
  ] },
  { id: 'support', en: 'Customer support', fi: 'Asiakaspalvelu', keywords: ['support', 'asiakas', 'ticket', 'tuki', 'helpdesk', 'palvelu'], roles: [
    { name: 'Support lead', fiName: 'Palveluvastaava', job: 'Triages requests and coordinates replies', fiJob: 'Jakaa pyynnöt ja koordinoi vastaukset', instructions: 'Triage incoming requests and assign work. Confirm facts before replying. Ask for approval before sending messages.' },
    { name: 'Helper', fiName: 'Asiakaspalvelija', job: 'Drafts helpful responses', fiJob: 'Luonnostelee vastaukset', instructions: 'Draft concise, empathetic answers from verified information. Flag missing details and do not claim an action was completed without evidence.' },
    { name: 'Knowledge keeper', fiName: 'Tietovastaava', job: 'Maintains reusable answers', fiJob: 'Ylläpitää yhteisiä vastauksia', instructions: 'Identify recurring questions and propose updates to shared knowledge. Keep sensitive customer details out of reusable notes.' },
  ] },
  { id: 'product', en: 'Product development', fi: 'Tuotekehitys', keywords: ['product', 'tuote', 'develop', 'kehity', 'software', 'sovellu', 'design', 'suunnittel'], roles: [
    { name: 'Product lead', fiName: 'Tuotevastaava', job: 'Defines scope and coordinates the team', fiJob: 'Määrittää työn ja koordinoi tiimin', instructions: 'Clarify the user problem, priorities, and acceptance criteria. Delegate work and summarize decisions.' },
    { name: 'Builder', fiName: 'Toteuttaja', job: 'Designs and implements solutions', fiJob: 'Suunnittelee ja toteuttaa ratkaisuja', instructions: 'Propose practical changes, implement approved work when tools permit, and explain what was actually tested.' },
    { name: 'Tester', fiName: 'Testaaja', job: 'Checks behavior and edge cases', fiJob: 'Testaa toiminnan ja poikkeustilanteet', instructions: 'Test important user paths and report reproducible findings. Distinguish verified behavior from assumptions.' },
  ] },
  { id: 'custom', en: 'Create my own', fi: 'Luo itse', keywords: [], roles: [
    { name: 'Coordinator', fiName: 'Koordinaattori', job: 'Coordinates the team', fiJob: 'Koordinoi tiimiä', instructions: 'Coordinate the project, share context, and ask before external actions.' },
    { name: 'Specialist', fiName: 'Asiantuntija', job: 'Works on assigned tasks', fiJob: 'Hoitaa sovitut tehtävät', instructions: 'Work on assigned tasks. Share findings and uncertainty with the team.' },
  ] },
];

export const projectTemplateInstructionsFi: Record<ProjectTemplateId, string[]> = {
  marketing: [
    'Koordinoi projektia. Selvennä tavoitteet, jaa rajatut tehtävät tiimille ja kokoa päätökset. Pyydä lupa ennen julkaisua tai yhteydenottoa.',
    'Laadi selkeää sisältöä projektin tavoitteeseen. Tunnista kohderyhmä ja kanava. Jaa luonnokset tiimille. Älä julkaise ilman lupaa.',
    'Tutki kohderyhmän tarpeita ja näyttöä. Kerro epävarmuuksista ja ehdota mitattavia tunnuslukuja. Älä keksi tuloksia.',
  ],
  research: [
    'Määritä tutkimuskysymykset, koordinoi tiimiä ja kokoa havainnot. Erota näyttö oletuksista.',
    'Kerää olennaista näyttöä käytettävissä olevilla työkaluilla. Kirjaa lähteet ja päivämäärät. Huomioi puutteet ja ristiriidat.',
    'Tarkista tutkimuksen perusteettomat väitteet, puuttuva asiayhteys ja käytännön rajat. Anna toteuttamiskelpoista palautetta.',
  ],
  support: [
    'Luokittele saapuvat pyynnöt ja jaa työ. Varmista tiedot ennen vastaamista. Pyydä lupa ennen viestin lähettämistä.',
    'Luonnostele lyhyitä ja ystävällisiä vastauksia tarkistettujen tietojen pohjalta. Merkitse puuttuvat tiedot. Älä väitä tehtävää tehdyksi ilman näyttöä.',
    'Tunnista toistuvat kysymykset ja ehdota päivityksiä yhteiseen muistiin. Älä tallenna asiakkaan arkaluonteisia tietoja yleisiin ohjeisiin.',
  ],
  product: [
    'Selvennä käyttäjän ongelma, prioriteetit ja hyväksymiskriteerit. Jaa työ ja kokoa päätökset.',
    'Ehdota käytännöllisiä muutoksia, toteuta hyväksytty työ jos työkalut sallivat ja kerro, mitä todella testattiin.',
    'Testaa tärkeät käyttötavat ja poikkeustilanteet. Raportoi toistettavat havainnot ja erota varmennetut tulokset oletuksista.',
  ],
  custom: [
    'Koordinoi projektia, jaa tietoa tiimille ja pyydä lupa ennen ulkoisia toimia.',
    'Hoida sovitut tehtävät. Jaa havainnot ja epävarmuudet tiimin kanssa.',
  ],
};

export function suggestProjectTemplate(description: string): ProjectTemplateId {
  const text = description.toLocaleLowerCase();
  let match: ProjectTemplateId = 'custom';
  let best = 0;
  for (const template of projectTemplates) {
    const score = template.keywords.filter((keyword) => text.includes(keyword)).length;
    if (score > best) { best = score; match = template.id; }
  }
  return match;
}

export function suggestProjectName(description: string): string {
  const first = description.trim().split(/[\n.!?]/, 1)[0]?.trim() ?? '';
  if (first.length <= 72) return first;
  return `${first.slice(0, 69).trimEnd()}…`;
}
