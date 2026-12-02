import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getLibraryPreview, projectPublicPreview } from './library-preview'
import { LibraryPreview } from './LibraryPreview'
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
  it('支持展示出处页码、查看原件缩略图与确认简介',async()=>{
    const onConfirm=vi.fn().mockResolvedValue(undefined)
    const onSource=vi.fn().mockResolvedValue('data:image/jpeg;base64,AAAA')
    const key={packageId:'pkg-1',packageVersion:'1',identity:'hash-1'}
    render(<LibraryPreview
      project={{id:'pkg-1',title:'合成剧本',detail:'4 人',status:'已准备',date:'1'}}
      preview={{playerCount:4,materialCount:2,roles:[{id:'r1',name:'角色 01'}],phases:[{id:'p1',title:'流程环节 1'}]}}
      introReview={{key,synopsisText:'候选简介文本',synopsisStatus:'pending',synopsisSources:[{fileId:'org-1',fileName:'手册.pdf',pageNumber:2}],roles:[{roleId:'r1',displayName:'角色甲',description:'候选角色介绍',status:'pending',imageUrl:null,sources:[{fileId:'r1-1',fileName:'角色甲.pdf',pageNumber:1}]}]}}
      onConfirmIntro={onConfirm}
      onPreviewSource={onSource}
      tab="overview"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)
    expect(screen.getByText('待确认')).toBeTruthy()
    fireEvent.click(screen.getByRole('button',{name:/手册\.pdf · 第 2 页/}))
    await waitFor(()=>expect(screen.getByRole('region',{name:'原件页缩略图'})).toBeTruthy())
    fireEvent.click(screen.getByRole('button',{name:'确认公开'}))
    await waitFor(()=>expect(onConfirm).toHaveBeenCalledWith('synopsis','','候选简介文本',false))
  })
  it('长流程可按幕筛选，保留各环的全局序号',()=>{
    const phases=Array.from({length:28},(_,index)=>({id:`p${index}`,title:`流程环节 ${index+1}`}))
    render(<LibraryPreview
      project={{id:'pkg-1',title:'合成剧本',detail:'4 人',status:'已准备',date:'1'}}
      preview={{roles:[],phases}}
      tab="flow"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)
    expect(screen.getAllByTestId('preview-phase')).toHaveLength(28)
    const lastGroup=screen.getByRole('button',{name:'第 5 段 · 6 环'})
    fireEvent.click(lastGroup)
    expect(lastGroup).toHaveAttribute('aria-pressed','true')
    const filtered=screen.getAllByTestId('preview-phase')
    expect(filtered).toHaveLength(6)
    expect(filtered[0]).toHaveTextContent('23流程环节 23')
    fireEvent.click(screen.getByRole('button',{name:'全部幕次 · 28 环'}))
    expect(screen.getAllByTestId('preview-phase')).toHaveLength(28)
  })
})
