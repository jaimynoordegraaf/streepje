/**
 * Beheer op het web: wat de app erover weet.
 *
 * De webpagina zelf staat in `web/`. De app doet maar één ding: een
 * groepsbeheerder koppelt er een e-mailadres aan (zie `app/groep/web.tsx` en
 * `supabase/024-web-beheer.sql`). Wie gekoppeld is logt daarna op de pagina in
 * met een link per e-mail.
 */

/**
 * Waar de beheerpagina staat. Alleen om te tonen en te delen; er hangt niets
 * van af. Pas dit aan als de pagina ergens anders komt te staan.
 *
 * Bewust niet onder /streepje/: dat is een WordPress-pagina, en een echte map met
 * die naam op de server zou hem verdringen.
 */
export const WEB_BEHEER_URL = 'https://scoutingjwf.nl/streepje-beheer/';

/** Een voorzichtige controle vooraf; de database controleert het nog eens. */
export function looksLikeEmail(text: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text.trim());
}

/** Het recht van een gekoppeld adres, in woorden. Fase 1 kent alleen het eerste. */
export function accessLabel(level: number): string {
  if (level === 1) return 'Kijken en exporteren';
  return `Recht ${level} (nog niet in gebruik)`;
}

/** De meldingen van de database in gewoon Nederlands. */
export function webAccessErrorText(message: string): string {
  if (/Only a group admin/i.test(message)) {
    return 'Alleen een groepsbeheerder kan dit. Dit toestel is geen groepsbeheerder van de groep.';
  }
  if (/valid e-mail/i.test(message)) return 'Dat is geen geldig e-mailadres.';
  if (/Could not find the function|does not exist|PGRST202/i.test(message)) {
    return 'De server is hier nog niet op ingesteld (migratie 024 ontbreekt). Vraag de beheerder van de app om hem te draaien.';
  }
  return message;
}
