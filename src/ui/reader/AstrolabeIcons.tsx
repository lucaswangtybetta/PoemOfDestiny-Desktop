import React from 'react';

// Only one set of symbols per reader, including when multiple historical floors are open.
export function AstrolabeIcons() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style={{position:'absolute',overflow:'hidden'}}>
      <defs>
        <symbol id="tavern-folio-quill" viewBox="0 0 30 30">
          <path d="M3 27C9 18 17 13 25 5M7.6 21.6C7.2 12.4 13 4.1 27.7 2.5c-.9 5.7-2.5 9-5.8 12l-4.8.7 2.7 1.4c-3.4 2.6-7.5 4-12.2 5ZM3 27h8.8M14.5 13l.6-5"/>
          <path d="M25.8 4 9 20c1.1-8.3 8-14.8 16.8-16" fill="currentColor" opacity=".22" stroke="none"/>
        </symbol>
        <symbol id="tavern-folio-star" viewBox="0 0 24 24">
          <path fill="currentColor" stroke="none" d="M12 0c1.3 9.5 2.2 10.5 12 12-9.8 1.5-10.7 2.5-12 12C10.7 14.5 9.8 13.5 0 12 9.8 10.5 10.7 9.5 12 0Z"/>
        </symbol>
        <symbol id="tavern-folio-angle" viewBox="0 0 24 24"><path d="m5 9 7 7 7-7" strokeWidth="1.9"/></symbol>
        <symbol id="tavern-folio-time" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l3.6 2"/></symbol>
        <symbol id="tavern-folio-sun" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="4.6"/><path d="M12 1.5v2.3M1.5 12h2.3M12 20.2v2.3M20.2 12h2.3M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>
        </symbol>
        <symbol id="tavern-folio-pin" viewBox="0 0 24 24">
          <path d="M19.2 10c0 5.5-7.2 12-7.2 12S4.8 15.5 4.8 10a7.2 7.2 0 1 1 14.4 0Z"/><circle cx="12" cy="10" r="2.5"/>
        </symbol>
        <symbol id="tavern-folio-coin" viewBox="0 0 24 24">
          <ellipse cx="9.3" cy="15.8" rx="6.6" ry="3"/><path d="M2.7 12v4m13.2-4v3.8M9 9.1V6m12.6.2v7.5c0 1.5-2.3 2.7-5.7 3M21.6 10c0 1.4-2.3 2.6-5.7 2.8"/>
          <ellipse cx="9.3" cy="12" rx="6.6" ry="3"/><ellipse cx="15.3" cy="6" rx="6.3" ry="2.9"/>
        </symbol>
        <symbol id="tavern-folio-key" viewBox="0 0 24 24">
          <path d="M13.3 13.6a5.8 5.8 0 1 0-3-3.1L2.5 18.3v3.2h3.7v-2.6h2.9v-2.5h1.5z"/><circle cx="16.8" cy="7.2" r="1.2"/>
        </symbol>
        <symbol id="tavern-folio-shift" viewBox="0 0 26 26">
          <path d="M2 13 13 2l11 11-11 11L2 13Z" strokeWidth="1.1" opacity=".82"/>
          <path d="M7.8 14.5V16M13 10v8M18.2 11.8v2.4" strokeWidth="2.2"/>
          <path d="M13 0v4M13 22v4M0 13h4M22 13h4" strokeWidth="1.1"/>
        </symbol>
        <symbol id="tavern-folio-book" viewBox="0 0 26 26">
          <path d="M13 7.2C10.2 5 6.5 4.8 2 5v14c3.8-.6 7.7-.3 11 1.7C16.3 18.7 20.2 18.4 24 19V5c-4.5-.2-8.2 0-11 2.2Zm0 0v13.5M5.2 9c1.5-.1 3.2.1 4.7.8m-4.7 2.6c1.5-.1 3.2.1 4.7.8"/>
          <path d="M17.1 6v7.3l1.9-1.6 1.9 1.6V5.2" strokeWidth="1.1" fill="currentColor" fillOpacity=".25"/>
        </symbol>
        <symbol id="tavern-folio-arrow" viewBox="0 0 24 16"><path d="M2 8h19m-5-5 5 5-5 5" strokeWidth="1.4"/></symbol>
        <symbol id="tavern-folio-flourish" viewBox="0 0 100 22">
          <g fill="currentColor" stroke="none">
            <path d="M50 0c.9 7.5 1.6 9.5 9 11-7.4 1.5-8.1 3.5-9 11-.9-7.5-1.6-9.5-9-11 7.4-1.5 8.1-3.5 9-11Z"/>
            <path d="m29 8 4 3-4 3-4-3Zm42 0 4 3-4 3-4-3Z"/>
            <circle cx="19" cy="11" r="1.1"/><circle cx="81" cy="11" r="1.1"/>
          </g>
          <path d="M0 11h14m72 0h14M35 11l10-4-4 4 4 4-10-4Zm30 0L55 7l4 4-4 4 10-4Z" fill="none" stroke="currentColor" strokeWidth=".85"/>
        </symbol>
        <symbol id="tavern-folio-compass" viewBox="0 0 320 140">
          <g color="inherit" opacity=".7" fill="none" stroke="currentColor" strokeWidth=".7">
            <g transform="translate(208 98) rotate(-18)">
              <circle r="89" opacity=".45"/><circle r="85"/><circle r="80" strokeDasharray=".65 3.54" strokeWidth="4"/>
              <circle r="75"/><circle r="56"/><circle r="50" strokeDasharray="1 4" strokeWidth="1.4"/><circle r="24"/><circle r="20" opacity=".55"/>
              <path d="M0-95V95M-97 0H97M-60-60 60 60M-60 60 60-60"/>
              <path id="tavern-folio-spire" d="m0-80 7 61L0-7l-7-12zM0-80v73" fill="currentColor" fillOpacity=".06"/>
              <use href="#tavern-folio-spire" transform="rotate(90)"/><use href="#tavern-folio-spire" transform="rotate(180)"/><use href="#tavern-folio-spire" transform="rotate(270)"/>
              <g transform="rotate(45) scale(.64)">
                <use href="#tavern-folio-spire"/><use href="#tavern-folio-spire" transform="rotate(90)"/><use href="#tavern-folio-spire" transform="rotate(180)"/><use href="#tavern-folio-spire" transform="rotate(270)"/>
              </g>
              <circle r="10" fill="currentColor" fillOpacity=".18"/>
              <circle r="4" fill="currentColor"/>
            </g>
            <ellipse cx="208" cy="98" rx="140" ry="31" transform="rotate(-14 208 98)" opacity=".72"/>
            <ellipse cx="208" cy="98" rx="122" ry="23" transform="rotate(18 208 98)" opacity=".5"/>
            <path d="M8 89 47 61l32 11 17-30 29 6 12-28 14 18" opacity=".6"/>
            <circle cx="47" cy="61" r="2" fill="currentColor"/><circle cx="79" cy="72" r="1.8" fill="currentColor"/><circle cx="125" cy="48" r="2" fill="currentColor"/>
            <circle cx="137" cy="20" r="2.5"/><circle cx="291" cy="70" r="3.6"/><circle cx="104" cy="96" r="2.6" fill="currentColor"/>
            <use href="#tavern-folio-star" x="90" y="36" width="12" height="12"/><use href="#tavern-folio-star" x="297" y="87" width="14" height="14"/><use href="#tavern-folio-star" x="146" y="33" width="10" height="10"/>
          </g>
        </symbol>
      </defs>
    </svg>
  );
}

export function FolioIcon({name,className=''}:{name:string; className?:string}) {
  return <svg className={'ff-i '+className} aria-hidden="true"><use href={'#tavern-folio-'+name}/></svg>;
}
