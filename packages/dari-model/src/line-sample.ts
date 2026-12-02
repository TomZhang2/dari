import type {LineSample} from '../../dari-core/src/model.ts';

export function lineSampleSql(sql:string,columns:string[],sample:LineSample):string {
    const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
    const fresh=(prefix:string)=>{
        while(columns.includes(prefix))prefix+='_';
        return quote(prefix);
    };
    const rank=fresh('_dari_sample_rank'),count=fresh('_dari_sample_count');
    const keys=[sample.x,...columns.filter(name=>name!==sample.x&&name!==sample.series)];
    const order=keys.map(quote).join(', ');
    const partition=sample.series===undefined?'':'PARTITION BY '+quote(sample.series);
    const projected=columns.map(quote).join(', ');
    const outputOrder=sample.series===undefined?rank:quote(sample.series)+', '+rank;
    const denominator='NULLIF('+count+' - 1, 0)';
    const bucket=(offset:number)=>`((${rank} - ${offset}) * ${sample.points-1}) / ${denominator}`;
    return `WITH ranked AS (
        SELECT ${projected}, ROW_NUMBER() OVER (${partition} ORDER BY ${order}) AS ${rank},
            COUNT(*) OVER (${partition}) AS ${count}
        FROM (${sql}) AS source
    )
    SELECT ${projected} FROM ranked
    WHERE ${count} <= ${sample.points} OR ${rank} = 1 OR ${bucket(1)} > ${bucket(2)}
    ORDER BY ${outputOrder}`;
}
