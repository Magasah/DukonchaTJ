// Owner-supplied procurement prices. Draft retail targets, not verified fee-inclusive offers.
export const servicePackages = {
 stars: [[50,90],[100,170],[200,330],[300,491],[500,795],[1000,1600]],
 premium: [[3,1320],[6,1720],[12,3050]],
};
export function packageProposal(kind, units) {
 if(!Object.hasOwn(servicePackages,kind))return null;
 const item=servicePackages[kind]?.find(([n])=>n===units);
 if(!item)return null;
 return {units:item[0],purchaseRub:item[1],targetTjs:Math.ceil(item[1]*21/170)*100};
}
export const publicPackages=Object.fromEntries(Object.entries(servicePackages).map(([kind,items])=>[kind,items.map(([units])=>{const p=packageProposal(kind,units);return {units,amount:p.targetTjs};})]));
