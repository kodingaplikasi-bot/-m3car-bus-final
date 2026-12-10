import type {BusUnit, RouteDefinition} from '../types/bus.ts';
import type {StoreData} from './store.ts';

export type VehicleIdentity = {poName:string; vehicleCode:string; plateNumber:string; busType:string; busColor:string; routeOrigin:string; routeDestination:string; fare:number; frontPhoto:string; rearPhoto:string};
export const vehicleKey=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,'');
export class VehicleError extends Error {}
export function readVehicle(body:Record<string,unknown>, buses:BusUnit[], exclude?:string):VehicleIdentity {
  const field=(k:string)=>typeof body[k]==='string'?(body[k] as string).trim():'';
  const poName=field('poName'),vehicleCode=field('vehicleCode').toUpperCase(),plateNumber=field('plateNumber').toUpperCase().replace(/\s+/g,' ');
  const busType=field('busType'),busColor=field('busColor'),routeOrigin=field('routeOrigin'),routeDestination=field('routeDestination');
  const fare=Number(body.fare),frontPhoto=field('frontPhoto'),rearPhoto=field('rearPhoto');
  if([poName,busType,busColor,routeOrigin,routeDestination].some(v=>!v||v.length>80)||routeOrigin.toLowerCase()===routeDestination.toLowerCase())throw new VehicleError('Nama PO, jenis, warna, asal dan tujuan wajib diisi.');
  if(!/^[A-Z0-9][A-Z0-9 .\/-]{0,23}$/.test(vehicleCode)||!vehicleKey(vehicleCode)||!/^[A-Z]{1,3}\s*\d{1,4}\s*[A-Z]{0,4}$/.test(plateNumber))throw new VehicleError('Kode kendaraan atau plat tidak valid.');
  if(!Number.isSafeInteger(fare)||fare<1||fare>100000000)throw new VehicleError('Harga tiket wajib diisi.');
  for(const photo of [frontPhoto,rearPhoto])if(!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)||photo.length>120000)throw new VehicleError('Foto depan dan belakang wajib berupa gambar valid, maksimal 120 KB setelah kompresi.');
  for(const b of buses)if(b.id!==exclude){
    const oldCode=b.vehicleCode||b.codeNumber||'';
    const oldPlate=b.plateNumber||(/^[A-Z]{1,3}\s*\d{1,4}\s*[A-Z]{0,4}$/i.test(b.codeNumber||'')?b.codeNumber:'');
    if(vehicleKey(oldCode)===vehicleKey(vehicleCode))throw new VehicleError('Kode kendaraan sudah digunakan.');
    if(oldPlate&&vehicleKey(oldPlate)===vehicleKey(plateNumber))throw new VehicleError('Plat nomor sudah digunakan.');
  }
  return {poName,vehicleCode,plateNumber,busType,busColor,routeOrigin,routeDestination,fare,frontPhoto,rearPhoto};
}
export function applyVehicleRoutes(data:StoreData,bus:BusUnit,vehicle:VehicleIdentity,allowRouteChanges=true){
  const current=data.routes.filter(r=>r.busId===bus.id);
  if(!allowRouteChanges&&current.length)return;
  if(current.length){
    const out=current.find(r=>r.directionType==='outbound')||current[0];
    const changed=out.origin.toLowerCase()!==vehicle.routeOrigin.toLowerCase()||out.destination.toLowerCase()!==vehicle.routeDestination.toLowerCase();
    if(changed&&data.bookings.some(b=>b.busId===bus.id&&!b.archived&&(b.paymentStatus==='pending'||b.paymentStatus==='paid'||b.paymentStatus==='recovered')))throw new VehicleError('Rute tidak dapat diganti selama masih memiliki booking aktif.');
    for(const r of current){
      if(changed){const reverse=r.directionType==='return';r.origin=reverse?vehicle.routeDestination:vehicle.routeOrigin;r.destination=reverse?vehicle.routeOrigin:vehicle.routeDestination;r.name=r.origin+' - '+r.destination;r.stops=[r.origin,r.destination];r.segmentPrices=[];}
      if(r.basePrice!==vehicle.fare)r.basePrice=vehicle.fare;
    }
  }else{
    const r:RouteDefinition={id:'route-'+bus.id,name:vehicle.routeOrigin+' - '+vehicle.routeDestination,origin:vehicle.routeOrigin,destination:vehicle.routeDestination,stops:[vehicle.routeOrigin,vehicle.routeDestination],directionType:'outbound',active:bus.active,basePrice:vehicle.fare,segmentPrices:[],busId:bus.id,schedules:bus.schedules,tripInfo:'',ledLabel:vehicle.routeOrigin+' - '+vehicle.routeDestination};
    data.routes.push(r);
  }
}
export function vehicleSnapshot(bus:BusUnit){return {busPoName:bus.poName||bus.name,busVehicleCode:bus.vehicleCode||bus.codeNumber,busPlateNumber:bus.plateNumber||'',busType:bus.busType||'',busColor:bus.busColor||'',busConductorName:bus.conductorName||''};}
