import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { getLibraryPreview, projectPublicPreview } from './library-preview'
import { LibraryPreview } from './LibraryPreview'
afterEach(cleanup)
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
  it('预览面板统计值从0起数，在750毫秒内收齐真实数量',()=>{
    vi.useFakeTimers()
    render(<LibraryPreview
      project={{id:'pkg-count',title:'计数剧本',detail:'4 人',status:'已准备',date:'1'}}
      preview={{playerCount:4,materialCount:8,roles:[{id:'r1',name:'角色一'},{id:'r2',name:'角色二'}],phases:[{id:'p1',title:'环节一'},{id:'p2',title:'环节二'},{id:'p3',title:'环节三'}]}}
      tab="overview"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)

    const players = screen.getByTestId('preview-stat-1')
    expect(players.textContent).toBe('0')
    act(() => { vi.advanceTimersByTime(800) })
    expect(players.textContent).toBe('4')
    vi.useRealTimers()
  })
  it('七环流程显示竖向时间线，并按95毫秒间隔逐节点点亮',()=>{
    vi.useFakeTimers()
    const phases=Array.from({length:7},(_,index)=>({id:`p${index}`,title:`流程环节 ${index+1}`}))
    render(<LibraryPreview
      project={{id:'pkg-flow',title:'流程剧本',detail:'6 人',status:'已准备',date:'1'}}
      preview={{playerCount:6,materialCount:48,roles:[],phases}}
      tab="flow"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)

    const timeline=document.querySelector('.preview-timeline')
    expect(timeline).not.toBeNull()
    expect(timeline?.querySelectorAll('.preview-timeline-node.is-visible')).toHaveLength(0)
    act(()=>{vi.advanceTimersByTime(120)})
    expect(timeline?.querySelectorAll('.preview-timeline-node.is-visible')).toHaveLength(1)
    act(()=>{vi.advanceTimersByTime(95)})
    expect(timeline?.querySelectorAll('.preview-timeline-node.is-visible')).toHaveLength(2)
    act(()=>{vi.advanceTimersByTime(120+6*95-215)})
    expect(timeline?.querySelectorAll('.preview-timeline-node.is-visible')).toHaveLength(7)
    vi.useRealTimers()
  })
  it('编辑公开简介时按300毫秒起始、每85毫秒显字，并在保存时闪金确认',async()=>{
    vi.useFakeTimers()
    const onConfirm=vi.fn().mockResolvedValue(undefined)
    render(<LibraryPreview
      project={{id:'pkg-edit',title:'复核剧本',detail:'6 人',status:'已准备',date:'1'}}
      preview={{roles:[],phases:[]}}
      introReview={{key:{packageId:'pkg-edit',packageVersion:'1',identity:'hash'},synopsisText:'真实简介',synopsisStatus:'pending',synopsisSources:[],roles:[]}}
      onConfirmIntro={onConfirm}
      tab="overview"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)

    fireEvent.click(screen.getByRole('button',{name:'改写'}))
    const editor=screen.getByRole('textbox',{name:'编辑剧本公开简介'}) as HTMLTextAreaElement
    expect(editor.readOnly).toBe(true)
    expect(editor.value).toBe('')
    act(()=>{vi.advanceTimersByTime(300)})
    expect(editor.value).toBe('真')
    act(()=>{vi.advanceTimersByTime(85*3)})
    expect(editor.value).toBe('真实简介')
    expect(editor.readOnly).toBe(false)
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'保存并确认公开'}));await Promise.resolve()})
    expect(onConfirm).toHaveBeenCalledWith('synopsis','','真实简介',false)
    expect(document.querySelector('.preview-intro-card.is-flashing')).not.toBeNull()
    expect(document.querySelector('.preview-intro-status[data-public="true"]')).not.toBeNull()
    vi.useRealTimers()
  })
  it('出处胶囊悬停时读取实际引用页缩略图',async()=>{
    const onPreview=vi.fn().mockResolvedValue('data:image/jpeg;base64,AAAA')
    render(<LibraryPreview
      project={{id:'pkg-source',title:'出处剧本',detail:'6 人',status:'已准备',date:'1'}}
      preview={{roles:[],phases:[]}}
      introReview={{key:{packageId:'pkg-source',packageVersion:'1',identity:'hash'},synopsisText:'摘要',synopsisStatus:'pending',synopsisSources:[{fileId:'source-1',fileName:'来源.pdf',pageNumber:3}],roles:[]}}
      onPreviewSource={onPreview}
      tab="overview"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)

    fireEvent.pointerEnter(screen.getByRole('button',{name:/来源\.pdf · 第 3 页/}))
    await act(async()=>{await Promise.resolve()})
    expect(onPreview).toHaveBeenCalledWith({fileId:'source-1',fileName:'来源.pdf',pageNumber:3})
    expect(document.querySelector('.preview-source-pop img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
  })
  it('按来源分类浏览真实原件页，跟随指针显示放大镜并从缩略图打开灯箱',async()=>{
    const onPreview=vi.fn().mockResolvedValue('data:image/jpeg;base64,AAAA')
    render(<LibraryPreview
      project={{id:'pkg-gallery',title:'原件剧本',detail:'6 人',status:'已准备',date:'1'}}
      preview={{roles:[],phases:[]}}
      introReview={{key:{packageId:'pkg-gallery',packageVersion:'1',identity:'hash'},synopsisText:'摘要',synopsisStatus:'pending',synopsisSources:[{fileId:'public-1',fileName:'公开资料.pdf',pageNumber:3}],roles:[{roleId:'r1',displayName:'角色一',description:'简介',status:'pending',imageUrl:null,sources:[{fileId:'role-1',fileName:'角色本.pdf',pageNumber:7}]}]}}
      onPreviewSource={onPreview}
      tab="overview"
      onTab={()=>{}}
      onOpen={()=>{}}
    />)

    fireEvent.click(screen.getByRole('button',{name:'查看原件源页'}))
    const publicPage=await screen.findByRole('button',{name:'公开资料 · 第 3 页'})
    expect(await screen.findByRole('button',{name:'角色本 · 第 7 页'})).not.toBeDisabled()
    expect(publicPage).not.toBeDisabled()
    fireEvent.pointerEnter(publicPage)
    expect(document.querySelector('.source-page-loupe img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA')
    fireEvent.click(publicPage)
    expect(screen.getByRole('dialog',{name:'公开资料 · 第 3 页'})).toBeTruthy()
    fireEvent.click(screen.getByRole('button',{name:'关闭原件页'}))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onPreview).toHaveBeenCalledTimes(2)
  })
  it('角色序数共享元素飞入详情并按源稿时长缩回列表',()=>{
    const originalAnimate=HTMLElement.prototype.animate
    let finish=()=>{}
    const animate=vi.fn((_keyframes:Keyframe[]|PropertyIndexedKeyframes|null,_options?:number|KeyframeAnimationOptions)=>{void _keyframes;void _options;return {set onfinish(callback:()=>void){finish=callback}} as unknown as Animation})
    Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,writable:true,value:animate})
    try{
      render(<LibraryPreview
        project={{id:'pkg-role',title:'角色剧本',detail:'6 人',status:'已准备',date:'1'}}
        preview={{roles:[{id:'r1',name:'一号位'}],phases:[]}}
        tab="roles"
        onTab={()=>{}}
        onOpen={()=>{}}
      />)
      fireEvent.click(screen.getByRole('button',{name:/一号位/}))
      expect(screen.getByTestId('role-detail')).toBeTruthy()
      expect(animate.mock.calls.map(([,options])=>typeof options==='number'?options:options?.duration)).toEqual([420,450])
      fireEvent.click(screen.getByRole('button',{name:'角色列表'}))
      const closeOptions=animate.mock.calls[2]?.[1]
      expect(typeof closeOptions==='number'?closeOptions:closeOptions?.duration).toBe(340)
      act(()=>finish())
      expect(screen.queryByTestId('role-detail')).toBeNull()
      expect(document.querySelector('.preview-role-grid.is-hidden')).toBeNull()
    }finally{
      Object.defineProperty(HTMLElement.prototype,'animate',{configurable:true,writable:true,value:originalAnimate})
    }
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
