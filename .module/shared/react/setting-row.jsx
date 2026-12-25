import React from './react-runtime.js';
/** @param {Record<string, any>} props */
export function SettingRow({label,description,children}){return <tr><td>{label}</td><td>{children}{description?<div className="settings-empty">{description}</div>:null}</td></tr>;}
