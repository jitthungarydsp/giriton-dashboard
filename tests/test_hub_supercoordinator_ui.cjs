const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('supercoordinator performance and statistics contain no financial cards',()=>{
 let source=fs.readFileSync('jitt_hub/courier360.js','utf8'),ctx={window:{hubSuperCoordinator:true},nf:new Intl.NumberFormat('hu-HU'),esc:String,monthLabel:String,c360OperationalMonth:()=> '2026-12',c360Missing:()=>'',c360Pair:()=>'',c360Table:()=>'',c360QualityComplaints:()=>'',c360QualityEvents:new Map(),huf:n=>String(n)};vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf('function c360Performance(p)'),source.indexOf('function c360Profile(p)')),ctx);
 const performance=ctx.c360Performance({performancePeriodStart:'2026-12-01',monthlyPerformance:{total:5,completed:3,city:3,express:0,other:0,tipHuf:9000},performanceAdjustments:{bonus:100}});
 assert.match(performance,/Teljesített túrák/);assert.doesNotMatch(performance,/Borravaló|Bónusz|9000/);
 vm.runInContext(source.slice(source.indexOf('function c360StatisticsCards('),source.indexOf('async function c360LoadMonthlyTab(')),ctx);
 const stats=ctx.c360StatisticsCards({summary:{routes:5,orders:4,tipsTotalHuf:9000},qualitySummary:{noShowCount:0,lateShiftCount:0,uncleanedTimeWindowLateCount:0,cleanedTimeWindowLateCount:0,details:{}}},null,'2026-12');
 assert.doesNotMatch(stats,/Borravaló|Várható bevétel|9000/);
});
