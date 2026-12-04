function meteoblueUrl(value) {
  const homepage = 'https://www.meteoblue.com/';
  if (!URL.canParse(value)) return homepage;
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname === 'www.meteoblue.com' ? url.href : homepage;
}

export function forecastCredits(forecast) {
  const credits = [
    { label: 'Open-Meteo', url: 'https://open-meteo.com/' },
    { label: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  ];
  if (forecast.sources?.includes('meteoblue'))
    credits.push({ label: 'meteoblue', url: meteoblueUrl(forecast.meteoblueAttributionUrl) });
  if (forecast.seeing)
    credits.push({ label: '7Timer!', url: 'https://www.7timer.info/about.php?lang=en' });
  return {
    credits,
    processing: forecast.regionalPreview
      ? 'Opracowanie PTMA · prognoza regionalna.'
      : forecast.sources?.includes('meteoblue')
        ? 'Opracowanie PTMA · średnia ważona · największa waga: meteoblue.'
        : 'Opracowanie PTMA · średnia ważona modeli Open-Meteo.',
  };
}
