import { createHash } from 'node:crypto';
import { xlsxRows } from './extraction-providers.mjs';
import { validateFeeObservation } from './fee-intelligence.mjs';
export const INGESTION_VERSION = 'financial-fee-import-v1';
export const IMPORT_FIELDS = ['source_object_id','service','charging_unit','currency','period_start','period_end','observed_amount','volume','base_amount'];
export const IMPORT_LIMITS = Object.freeze({ bytes: 65536, rows: 100, columns: 40 });
export const fingerprint = data => createHash('sha256').update(data).digest('hex');
const invalid = code => { const e = new Error(code); e.code = code; throw e; };
/** Registros do CSV com a linha do arquivo em que cada um começa; linha toda vazia não vira registro. */
export function csvRecords(text, delimiter = ',', maxRows = IMPORT_LIMITS.rows) {
 if (![';',','].includes(delimiter)) invalid('invalid_delimiter');
 const rows=[];let row=[],cell='',quoted=false,afterQuote=false,line=1,start=1;
 text=text.replace(/^\uFEFF/,'');
 const pushCell=()=>{if(cell.length>2000)invalid('cell_too_large');row.push(cell);cell='';afterQuote=false;if(row.length>IMPORT_LIMITS.columns)invalid('too_many_columns');};
 const pushRow=()=>{pushCell();if(row.some(v=>v!==''))rows.push({cells:row,line:start});row=[];start=line+1;if(rows.length>maxRows+1)invalid('too_many_rows');};
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(quoted&&(c==='\n'||(c==='\r'&&text[i+1]!=='\n')))line++;
  if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}else cell+=c;continue;}
  if(c==='"'){if(cell||afterQuote)invalid('invalid_csv_quote');quoted=true;continue;}
  if(c===delimiter){pushCell();continue;}
  if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;pushRow();line++;continue;}
  if(afterQuote)invalid('invalid_csv_after_quote');cell+=c;
 }
 if(quoted)invalid('unclosed_csv_quote');if(cell||row.length||afterQuote)pushRow();return rows;
}
export const csvRows=(...args)=>csvRecords(...args).map(record=>record.cells);
function numeric(value, numberFormat, scale, format) {
  if (numberFormat === undefined) {
    // Célula "1.500" pode ser texto com milhar ou número decimal: em dinheiro a leitura não prova qual, então é recusada.
    if (format === 'xlsx' && scale === 2 && /^[1-9]\d{0,2}\.\d{3}$/.test(value)) return value;
    return /^\d+(?:[.,]\d{1,6})?$/.test(value) ? Number(value.replace(',', '.')) : value;
  }
  const parsed = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,6}))?$/.exec(value);
  if (!parsed) return value;
  const whole = parsed[1].replaceAll('.', '').replace(/^0+(?=\d)/, '');
  const fraction = (parsed[2] ?? '').replace(/0+$/, '');
  if (fraction.length > scale) return value;
  const canonical = fraction ? whole + '.' + fraction : whole;
  const amount = Number(canonical);
  // Recusa quando o número aceito pelo DTO descartaria dígitos da fonte.
  return Number.isFinite(amount) && String(amount) === canonical ? amount : value;
}
// `maxRows`: cronograma de amortização passa de 100 linhas; o limite de bytes e de colunas é o mesmo.
export function parseImport({bytes,format,delimiter=',',maxRows=IMPORT_LIMITS.rows}){
 if(!Buffer.isBuffer(bytes)||bytes.length>IMPORT_LIMITS.bytes||bytes.length===0)invalid('invalid_file_size');
 let raw,locators=null;
 if(format==='csv'){
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{invalid('invalid_utf8');}
  raw=csvRows(text,delimiter,maxRows);
 }else if(format==='xlsx'){const parsed=xlsxRows(bytes,{preserveColumns:true,rejectFormulas:true});raw=parsed.map(r=>r.cells);locators=parsed.map(r=>r.locator);}
 else invalid('unsupported_import_format');
 if(raw.length<2||raw.length>maxRows+1)invalid('invalid_row_count');
 const columns=raw[0].map(v=>String(v).trim());
 if(columns.length>IMPORT_LIMITS.columns||columns.some(v=>!v||v.length>100)||new Set(columns).size!==columns.length)invalid('ambiguous_columns');
 return {raw,locators,columns};
}
// Inspection never returns cell values, writes rows or authorizes confirmation.
export function inspectFeeImport(input){
 const {raw,columns}=parseImport(input);
 return {api_version:INGESTION_VERSION,file_fingerprint:fingerprint(input.bytes),format:input.format,columns,row_count:raw.length-1,fields:IMPORT_FIELDS,required_fields:IMPORT_FIELDS.filter(k=>!['volume','base_amount'].includes(k)),limits:IMPORT_LIMITS,confirmation_required:true};
}
export function feeImportPreview({bytes,format,mapping,source_reference,delimiter=',',number_format,today=new Date().toISOString().slice(0,10)}){
 if (number_format !== undefined && (number_format !== 'pt-BR' || format !== 'csv')) invalid('invalid_import_number_format');
 if(!/^[\p{L}\p{N} ._:/-]{3,100}$/u.test(source_reference||''))invalid('invalid_import_source');
 const {raw,locators,columns}=parseImport({bytes,format,delimiter});
 if(!mapping||typeof mapping!=='object'||Array.isArray(mapping)||Object.keys(mapping).some(k=>!IMPORT_FIELDS.includes(k))||Object.values(mapping).some(v=>typeof v!=='string'||!columns.includes(v))||new Set(Object.values(mapping)).size!==Object.values(mapping).length)invalid('invalid_column_mapping');
 const required=IMPORT_FIELDS.filter(k=>!['volume','base_amount'].includes(k));
 if(required.some(k=>!mapping[k]))invalid('incomplete_column_mapping');
 const sha=fingerprint(bytes);
 const rowsBySource = new Map();
 const rows=raw.slice(1).map((cells,index)=>{
  const values=Object.fromEntries(Object.entries(mapping).map(([key,column])=>[key,String(cells[columns.indexOf(column)]??'').trim()]));
  const errors=[];
  if (format === 'csv' && cells.slice(columns.length).some(cell => cell.trim() !== '')) {
    errors.push({ column: null, code: 'unexpected_columns', suggestion: 'Confira o delimitador e use aspas quando um valor contiver esse caractere.' });
  }
  for(const key of required)if(!values[key])errors.push({column:mapping[key],code:'required',suggestion:'Informe o valor da coluna.'});
  if(!/^[A-Za-z0-9._:-]{1,80}$/.test(values.source_object_id||''))errors.push({column:mapping.source_object_id,code:'invalid_source_id',suggestion:'Use identificador externo estável, com até 80 caracteres.'});
  for(const key of ['observed_amount','volume','base_amount'])if(values[key]!==undefined){if(values[key]===''&&key!=='observed_amount')delete values[key];else values[key]=numeric(values[key],number_format,key==='volume'?6:2,format);}
  values.currency=values.currency.toUpperCase();values.source_type='other_import';
  values.source_reference=`${source_reference}/${values.source_object_id}`;values.evidence_reference=`file:sha256:${sha}`;
  const unread = ['observed_amount', 'volume', 'base_amount'].filter(key => typeof values[key] === 'string' && values[key] !== '');
  for (const key of unread) errors.push({ column: mapping[key], code: 'invalid_number', suggestion: format === 'xlsx' ? 'Formate a célula como número.' : number_format === 'pt-BR' ? 'Escreva como 1.234,56 ou escolha o outro formato de valores.' : 'Escreva com ponto decimal e sem milhar, como 1234.56.' });
  const problem=validateFeeObservation(values,today);if(problem&&!unread.length)errors.push({column:null,code:'invalid_fee_observation',suggestion:problem});
  const state = errors.some(error => error.code === 'required') ? 'incomplete' : errors.length ? 'invalid' : 'valid';
  const line=locators?Number(/[A-Z]+(\d+)$/.exec(locators[index+1])?.[1]):index+2;
  const result = { line, source_locator: locators ? locators[index + 1] : `registro ${index + 2}`, state, values, errors };
  if (state === 'valid') {
    const group = rowsBySource.get(values.source_reference) ?? [];
    group.push(result);
    rowsBySource.set(values.source_reference, group);
  }
  return result;
 });
 // A confirmação pode selecionar qualquer linha válida ou duplicada. Uma
 // divergência dentro da origem precisa bloquear todas as linhas do grupo.
 for (const group of rowsBySource.values()) {
   const first = JSON.stringify(group[0].values);
   if (group.some(row => JSON.stringify(row.values) !== first)) {
     for (const row of group) row.state = 'conflicting';
   } else {
     for (const row of group.slice(1)) row.state = 'duplicate';
   }
 }
 if(new Set(rows.map(r=>r.line)).size!==rows.length)invalid('ambiguous_row_numbers');
 const numberConvention = number_format === undefined ? {} : { number_format };
 return {api_version:INGESTION_VERSION,file_fingerprint:sha,fingerprint:fingerprint(JSON.stringify({sha,mapping,source_reference,delimiter,format,...numberConvention})),...numberConvention,columns,mapping,rows,
  confirmation_required:true,limits:IMPORT_LIMITS,stats:Object.fromEntries(['valid','invalid','incomplete','duplicate','conflicting'].map(state=>[state,rows.filter(r=>r.state===state).length]))};
}
