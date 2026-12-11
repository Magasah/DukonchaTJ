import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import sharp from 'sharp';
import { images } from './database.mjs';
import { artwork } from './seeds.mjs';

const invalid = res => res.status(400).json({error:'invalid'});
const integer = (value,max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const valid = (value,max=90) => typeof value === 'string' && value.length <= max;
const title = value => valid(value) && value.trim();
const fields = ['nameRu','nameTj','slug','visible','position'];
const brandFields = [...fields,'sectionId','logo','descriptionRu','descriptionTj'];
const productFields = ['category','brandId','nameRu','nameTj','amount','stock','image','demo','published',
  'descriptionRu','descriptionTj','kind','denomination','region','term','delivery','confirmed','archived','cover'];

function save(db, table, columns, row, id, res) {
  const values = columns.map(key => typeof row[key] === 'boolean' ? Number(row[key]) : row[key]);
  if (!id) {
    const result = db.prepare('INSERT INTO '+table+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+') RETURNING *').get(...values);
    return res.status(201).json(result);
  }
  if (!integer(row.revision, Number.MAX_SAFE_INTEGER)) return invalid(res);
  const result = db.prepare('UPDATE '+table+' SET '+columns.map(key => key+'=?').join(',')+
    ',revision=revision+1 WHERE id=? AND revision=? RETURNING *').get(...values,id,row.revision);
  return result ? res.json(result) : res.status(409).json({error:'stale'});
}

export function catalogRoutes(app, db) {
  function media(id) {
    return valid(id) && (!id || artwork.has(id) || !!db.prepare('SELECT 1 FROM media WHERE id=?').get(id));
  }
  app.get('/media/:id', (req,res) => {
    const path = artwork.get(req.params.id);
    if (path) return res.sendFile(fileURLToPath(new URL('../public/'+path,import.meta.url)));
    const item = db.prepare('SELECT content FROM media WHERE id=?').get(req.params.id);
    if (!item) return res.sendStatus(404);
    res.type('webp').send(Buffer.from(item.content));
  });
  app.post('/api/owner/media',express.raw({type:['image/jpeg','image/png','image/webp'],limit:'3mb'}),async (req,res) => {
    if (!Buffer.isBuffer(req.body)) return invalid(res);
    const bytes = req.body;
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    const png = bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
    const webp = bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
    if (!jpeg && !png && !webp) return invalid(res);
    let output;
    try {
      const image = sharp(req.body,{limitInputPixels:16000000,failOn:'warning'});
      const info = await image.metadata();
      if (!['jpeg','png','webp'].includes(info.format) || req.get('content-type') !== 'image/'+info.format || info.pages > 1) return invalid(res);
      output = await image.rotate().resize(960,960,{fit:'inside',withoutEnlargement:true}).webp({quality:84}).toBuffer();
    } catch { return invalid(res); }
    const id = randomUUID();
    db.prepare('INSERT INTO media VALUES(?,?)').run(id,output);
    res.status(201).json({id});
  });
  for (const table of ['sections','brands','products']) {
    const path = '/api/owner/'+table;
    app.post(path, write);
    app.patch(path+'/:id', write);
    function write(req,res) {
      const id = req.params.id === undefined ? 0 : Number(req.params.id);
      if (req.params.id !== undefined && (!Number.isSafeInteger(id) || id < 1)) return invalid(res);
      const old = id ? db.prepare('SELECT * FROM '+table+' WHERE id=?').get(id) : null;
      if (id && !old) return res.status(404).json({error:'missing'});
      const row = { descriptionRu:'',descriptionTj:'',logo:'',cover:'',kind:'other',term:'',region:'',denomination:'',
        delivery:'',confirmed:false,archived:false,image:'',published:false,...old,...req.body };
      if (id && !Object.hasOwn(req.body,'revision')) return invalid(res);
      if (!title(row.nameRu) || !title(row.nameTj) || !valid(row.descriptionRu,600) || !valid(row.descriptionTj,600)) return invalid(res);
      if (table !== 'products') {
        if (!valid(row.slug,60) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug) ||
            typeof row.visible !== 'boolean' || !integer(row.position,100000)) return invalid(res);
        if (table === 'brands' && (!media(row.logo) || !integer(row.sectionId,Number.MAX_SAFE_INTEGER) ||
            !db.prepare('SELECT 1 FROM sections WHERE id=?').get(row.sectionId))) return invalid(res);
        if (db.prepare('SELECT 1 FROM '+table+' WHERE slug=? AND id<>?').get(row.slug,id)) return invalid(res);
        return save(db,table,table === 'brands' ? brandFields : fields,row,id,res);
      }
      const brand = Number.isSafeInteger(row.brandId)
        ? db.prepare('SELECT b.id,s.slug FROM brands b JOIN sections s ON s.id=b.sectionId WHERE b.id=?').get(row.brandId)
        : valid(row.category) && db.prepare('SELECT b.id,s.slug FROM brands b JOIN sections s ON s.id=b.sectionId WHERE s.slug=? ORDER BY b.id').get(row.category);
      if (!brand || (row.brandId != null && row.brandId !== brand.id)) return invalid(res);
      row.brandId = brand.id;
      row.category = brand.slug;
      row.demo = old ? !!old.demo : row.demo;
      if (typeof row.demo !== 'boolean' || !integer(row.stock,100000) ||
          (row.amount !== null && (!integer(row.amount,100000000) || !row.amount)) ||
          ![true,false,0,1].includes(row.published) || ![true,false,0,1].includes(row.archived) ||
          ![true,false,0,1].includes(row.confirmed) || !title(row.kind) ||
          ![row.term,row.region,row.denomination].every(value => valid(value)) ||
          !['','gift','activation'].includes(row.delivery) || (row.delivery && !row.confirmed) ||
          (row.image !== '' && !images.has(row.image)) || !media(row.cover)) return invalid(res);
      if (row.archived) row.published = false;
      if (row.published && !row.demo) return res.status(409).json({error:'draftOnly'});
      if (row.published && (!row.amount || (row.kind === 'card' && (!title(row.region) || !title(row.denomination))))) return invalid(res);
      return save(db,table,productFields,row,id,res);
    }
  }
}
