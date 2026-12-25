export const fmt = (d: Date | null | undefined) =>
  d
    ? new Intl.DateTimeFormat('fr-FR', {
        dateStyle: 'short',
        timeStyle: 'short',
        timeZone: 'Africa/Casablanca',
      }).format(d)
    : '';
