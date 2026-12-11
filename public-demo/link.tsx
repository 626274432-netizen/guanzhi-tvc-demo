import React from 'react';
export default function Link({href,...props}:any){return <a {...props} href={typeof href==='string'&&href.startsWith('/')?'#'+href:href}/>;}
