import {test} from "node:test";
import assert from "node:assert/strict";
import {CUSTOM_PACKAGE_ID, validateBasePackage, basePriceForForm, bookingPackageDetails, restorePackageForm, bookingBlockedTimes} from "../lib/manual-booking-package.js";
import {normalizeDraftForm} from "../server/bookingDrafts.js";

const pkg = {id:"solo", name:"Solo", default_price:699, duration_minutes:30};
const custom = {packageId:CUSTOM_PACKAGE_ID,customPackageName:" Valentine's Mini Session ",customPackagePrice:"1499.50",customPackageDuration:"90"};
test("custom package uses only the requested price, label and duration",()=>{
  assert.equal(validateBasePackage(custom,null),"");
  assert.equal(basePriceForForm(custom,null),1499.5);
  const result=bookingPackageDetails(custom,null,[{type:"CUSTOM",name:"Print",price:100,durationMinutes:0}]);
  assert.equal(result.name,"Valentine's Mini Session");
  assert.equal(result.packageId,null);
  assert.equal(result.basePrice,1499.5);
  assert.equal(result.durationMinutes,90);
  assert.equal(result.additionalItems[0].price,100);
  const restored=restorePackageForm({package_details:result},[],{},null);
  assert.equal(restored.packageId,CUSTOM_PACKAGE_ID);
  assert.equal(restored.customPackageName,result.name);
  assert.equal(restored.customPackagePrice,"1499.5");
  assert.equal(restored.customPackageDuration,"90");
  assert.equal(restored.additionalItems[0].price,"100");
});
test("invalid custom forms cannot be confirmed, including blank price",()=>{
  for(const inconsistent of [{customPackageName:""},{customPackagePrice:""},{customPackagePrice:"-1"},{customPackagePrice:"10.123"},{customPackagePrice:"Infinity"},{customPackageDuration:"0"},{customPackageDuration:"721"}]){
    assert.notEqual(validateBasePackage({...custom,...inconsistent},null),"");
  }
  assert.equal(validateBasePackage({...custom,customPackagePrice:"0"},null),"");
});
test("catalogue override never mutates catalogue price and survives reopening",()=>{
  const override={packageId:pkg.id,priceOverrideEnabled:true,priceOverride:"499"};
  const result=bookingPackageDetails(override,pkg,[]);
  assert.equal(result.basePrice,499);
  assert.equal(pkg.default_price,699);
  assert.equal(result.priceOverridden,true);
  assert.equal(restorePackageForm({package_details:result},[pkg],{},null).priceOverride,"499");
  assert.equal(basePriceForForm({packageId:pkg.id},pkg),699);
  assert.notEqual(validateBasePackage({...override,priceOverride:""},pkg),"");
});
test("legacy edit retains previous price instead of repricing at current rate",()=>{
  const restored=restorePackageForm({package_price:599},[pkg],{additionalItems:[]},pkg);
  assert.equal(restored.priceOverrideEnabled,true);
  assert.equal(restored.priceOverride,"599");
});
test("draft preserves incomplete custom and special price fields without side effects",()=>{
  const draft=normalizeDraftForm({...custom,customPackagePrice:"",priceOverrideEnabled:true,priceOverride:"350"});
  assert.equal(draft.packageId,CUSTOM_PACKAGE_ID);
  assert.equal(draft.customPackagePrice,"");
  assert.equal(draft.customPackageName,custom.customPackageName);
  assert.equal(draft.customPackageDuration,"90");
  assert.equal(draft.priceOverrideEnabled,true);
  assert.equal(draft.priceOverride,"350");
});
test("custom session blocks occupied hourly slots, including reset period",()=>{
  assert.deepEqual(bookingBlockedTimes({shoot_time:"10:00",package_details:{durationMinutes:90}}),["10:00","11:00"]);
  assert.deepEqual(bookingBlockedTimes({shoot_time:"10:00",package_details:{durationMinutes:60}}),["10:00","11:00"]);
  assert.deepEqual(bookingBlockedTimes({shoot_time:"10:00"}),["10:00"]);
});
test("combined session cannot exceed duration bounds",()=>{
  assert.throws(()=>bookingPackageDetails(custom,null,[{type:"PACKAGE",durationMinutes:700,price:100}]),/duration/);
});
