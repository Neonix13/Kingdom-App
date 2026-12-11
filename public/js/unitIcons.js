// Unit emblems (48×48 filled silhouettes in currentColor): used wherever a unit needs a small symbol
(function () {
  const S = (d) => `<svg class="ku-ico" viewBox="0 0 48 48" fill="currentColor" fill-rule="evenodd" aria-hidden="true">${d}</svg>`;
  const horse = 'M13 46C11 37 10.5 27 14.5 18C15.3 14.5 16 12 16.6 9.5L16 2.5L19.6 6.8L22.2 3L23.4 8.6C27 10 30 12.5 32.5 15.8L40 25C41.6 27 41.6 29.6 40.2 31.2L37.4 31.2L38.8 32.6C37.4 34 35.4 34.2 33.5 33.2L28.5 30.5C26.5 30 25.2 31.5 25.8 34C26.8 38 29 42 31 46Z'
    + 'M23.2 16.2a1.9 1.2 30 1 0 3.8 0a1.9 1.2 30 1 0-3.8 0Z' + 'M37.2 27.2a1.1 .9 0 1 0 2.2 0a1.1 .9 0 1 0-2.2 0Z';
  const mane = '<path d="M17 9C13 10.5 9.5 14 8 19.5C9.5 18.8 11 18.6 12.6 18.8C9.5 21.5 7 25 6.5 29C8 28 9.6 27.6 11.2 27.8C9 30.5 7.6 34 7.6 38C8.6 37 9.8 36.4 11.2 36.3L13 30L14.5 18Z"/>';
  const bow = '<path d="M5 17C6 9 9 6 17 5C29 6 40 14 42 27C43 35 40 40 31 43" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>'
    + '<path d="M5 17L31 43" stroke="currentColor" stroke-width="1.4"/>'
    + '<path d="M9 39L36 12" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>'
    + '<path d="M43 5L40.5 15.5L32.5 7.5Z"/>'
    + '<path d="M11 37L5 37L3 40L8.5 40Z"/><path d="M11 37L11 43L8 45L8 39.5Z"/>';
  const ICONS = {
    pietaille: S('<path d="M14 4V12C14 17 18 20.5 24 20.5S34 17 34 12V4" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>'
      + '<rect x="22.4" y="3" width="3.2" height="19" rx="1.6"/><rect x="22.4" y="19" width="3.2" height="26" rx="1.6"/><rect x="19" y="21" width="10" height="3" rx="1.5"/>'),
    soldats: S('<path d="M24 2L27.5 9V31H20.5V9ZM23.3 10.5V29H24.7V10.5Z"/><rect x="12.5" y="31" width="23" height="4" rx="2"/>'
      + '<rect x="21.8" y="35" width="4.4" height="7" rx="1"/><circle cx="24" cy="44" r="2.7"/>'),
    phalange: S(''
      + '<path d="M24 5L40 10V22C40 33 33 40 24 44C15 40 8 33 8 22V10ZM24 9L36.4 12.9V22C36.4 30.8 31 36.4 24 40C17 36.4 11.6 30.8 11.6 22V12.9Z"/>'
      + '<path d="M24 13L32.8 15.8V22C32.8 28.5 29 33 24 35.9C19 33 15.2 28.5 15.2 22V15.8ZM22.8 17V32H25.2V17Z"/>'),
    lancier: S('<path d="M24 1.5C28.3 6.5 28.3 11.5 24 16.5C19.7 11.5 19.7 6.5 24 1.5ZM23.4 5V14H24.6V5Z"/><rect x="21.2" y="16.5" width="5.6" height="2.6" rx="1"/>'
      + '<rect x="22.7" y="19" width="2.6" height="27" rx="1.3"/><path d="M22.4 20C17.5 22.5 15.8 27.5 17.6 32.5C18.6 28.5 20.4 25.6 22.4 23.6Z"/><path d="M25.6 20C30.5 22.5 32.2 27.5 30.4 32.5C29.4 28.5 27.6 25.6 25.6 23.6Z"/>'),
    espion: S('<path d="M24 3C34.5 3 42.5 12.5 42.5 26C42.5 36.5 36 43.5 24 45C12 43.5 5.5 36.5 5.5 26C5.5 12.5 13.5 3 24 3ZM24 13.5C30.8 13.5 35 18.6 35 25S30.8 37 24 37S13 31.4 13 25S17.2 13.5 24 13.5Z"/>'
      + '<path d="M13 21.5H35V28.5H13ZM16.6 25a2.9 1.8 0 1 0 5.8 0a2.9 1.8 0 1 0-5.8 0ZM25.6 25a2.9 1.8 0 1 0 5.8 0a2.9 1.8 0 1 0-5.8 0Z"/>'),
    assassin: S('<path d="M24 46L20.2 31V20.5H27.8V31ZM23.4 22V33H24.6V22Z"/><rect x="14.5" y="17" width="19" height="3.6" rx="1.8"/>'
      + '<rect x="21.8" y="7.5" width="4.4" height="9.5" rx="1"/><circle cx="24" cy="5.2" r="2.8"/>'
      + '<path d="M35.5 31C35.5 31 31.5 36 31.5 38.8a4 4 0 0 0 8 0C39.5 36 35.5 31 35.5 31Z"/>'),
    cavalier_leger: S(`<path d="${horse}"/>${mane}`),
    cavalier_lourd: S(`<path d="${horse}M27.5 13.4L36.6 24.8L35 26L26 14.6ZM12.6 31L26.6 34.4L27 36.2L12.5 33ZM12.4 38.6L28.4 41.4L28.9 43.2L12.6 40.6Z"/>${mane}`
      + '<path d="M18.5 4C17 0 21-.5 24 1.5C25.5 2.5 26 4 25.5 5.5C24 4.2 22 4 20.5 5.5Z"/>'),
    archer: S(bow),
    archer_elite: S('<g transform="translate(10 11) scale(.76)">' + bow + '</g><path d="M1.5 12L2.6 2.5L6.6 6.6L9.5 1L12.4 6.6L16.4 2.5L17.5 12Z"/><rect x="1.5" y="13.3" width="16" height="2.8" rx="1"/>'),
    batisseurs: S('<g transform="rotate(-38 24 24)"><path d="M11 5H33C35 5 36.5 6.5 36.5 8.5V12.5C36.5 14.5 35 16 33 16H11Z"/><path d="M11 5L7 7V14L11 16Z"/><rect x="21.6" y="16" width="4.8" height="29" rx="2.2"/></g>'
      + '<g transform="rotate(38 24 24)"><path d="M21.5 4H26.5V16H21.5ZM21.5 4L24 1.5L26.5 4Z"/><rect x="20.8" y="18" width="6.4" height="25" rx="3"/><rect x="22.4" y="16" width="3.2" height="2.5"/></g>'),
    char: S('<path d="M24 3a21 21 0 1 0 .01 0ZM24 7.6a16.4 16.4 0 1 1-.01 0Z"/><circle cx="24" cy="24" r="5"/>'
      + '<g stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M24 8V19M24 29V40M8 24H19M29 24H40M12.7 12.7L20.5 20.5M27.5 27.5L35.3 35.3M35.3 12.7L27.5 20.5M20.5 27.5L12.7 35.3"/></g>'
      + '<path d="M24 22.2a1.8 1.8 0 1 0 .01 0Z" fill="#000" fill-opacity=".35"/>'),
    general: S('<rect x="8.5" y="5" width="3.2" height="41" rx="1.6"/><circle cx="10.1" cy="4" r="3"/>'
      + '<path d="M11.7 7C19.5 3.5 25.5 10 33.5 6.8C36.5 5.6 39.5 5.4 42.5 6.5L38.5 14.5L42.5 22.5C34.5 21.3 28.5 25.8 20 22.8C17 21.8 14.3 21.8 11.7 22.8Z'
      + 'M25 10.5L26.3 13.2L29.2 13.5L27 15.5L27.6 18.4L25 16.9L22.4 18.4L23 15.5L20.8 13.5L23.7 13.2Z"/>'),
  };
  self.KB_UNIT_ICONS = ICONS;
  self.KBUnitIcon = (typeId, isGeneral) => (isGeneral ? ICONS.general : ICONS[typeId] || ICONS.soldats);
})();
