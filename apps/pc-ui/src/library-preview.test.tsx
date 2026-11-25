import { describe, expect, it } from 'vitest'
import { getLibraryPreview, projectPublicPreview } from './library-preview'
describe('只读合成预览投影',()=>{
  it('未授权介绍及额外字段不进入公开投影',()=>{
    const result=projectPublicPreview({playerCount:1,roles:[{id:'r1',name:'角色 01',approvedForSelection:false,description:'SYNTHETIC_UNAPPROVED_SENTINEL',imageAssetId:'unapproved'}],phases:[{id:'p1',approvedForPreview:false,title:'SYNTHETIC_PRIVATE_SENTINEL'}]})
    expect(result.roles[0]).toEqual({id:'r1',name:'角色 01'})
    expect(result.phases[0].title).toBe('流程环节 1')
    expect(JSON.stringify(result)).not.toContain('SYNTHETIC_')
  })
  it('批准的介绍也不能引用任意远程或未知资产',()=>{
    const result=projectPublicPreview({roles:[{id:'r1',name:'角色 01',approvedForSelection:true,description:'合成公开角色介绍',imageAssetId:'https://invalid.example/asset'}],phases:[]})
    expect(result.roles[0]).toEqual({id:'r1',name:'角色 01',description:'合成公开角色介绍'})
  })
  it('旧包缺失预览时不编造人数或准备状态',()=>{
    expect(getLibraryPreview('missing')).toEqual({roles:[],phases:[]})
  })
})
