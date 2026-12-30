"""Direct TikTok Web client —AvarynDev.

Uses curl_cffi (Chrome TLS impersonation) + tiktok_signer.py (webmssdk 2.0.0.561
pure-Python signer, Apache-2.0 from Evil0ctal/Douyin_TikTok_Download_API).
Modes: search <keyword> [count] | detail <url|id>
       download <url|id> [out|type] [type] [custom]   (auto | video | photo | audio; custom = first n photos)
       users <name> [count] | stalk <@user|id> [count] | live <room_id|url|@handle>
Returns compact metadata (no timestamps). Called by tiktok.js.
"""

import asyncio
import json
import os
import re
import sys
import time

from curl_cffi import requests as creq

import tiktok_signer as signer

UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')
WWW = 'https://www.tiktok.com'
WEBCAST = 'https://webcast.tiktok.com'
UNIVERSAL = re.compile(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', re.S)
VIDEO_ID = re.compile(r'\d{15,22}')
ROOM_ID = re.compile(r'room[_-]?id[=:"\\\s]+"?(\d{15,22})', re.I)
CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache')
CACHE_FILE = os.path.join(CACHE_DIR, 'cache_file')
CACHE_TTL = 15 * 60
STALK_CACHE_FILE = os.path.join(CACHE_DIR, 'cache_stalk')
STALK_CACHE_TTL = 5 * 60


def fmt_count(n):
    n = int(n or 0)
    if n >= 1_000_000:
        return f'{n / 1_000_000:.1f}M'
    if n >= 1_000:
        return f'{n / 1_000:.1f}K'
    return str(n)


def fmt_duration(sec):
    sec = int(sec or 0)
    return f'{sec // 60}:{sec % 60:02d}'


def normalize(it):
    a = it.get('author') or {}
    v = it.get('video') or {}
    s = it.get('stats') or {}
    m = it.get('music') or {}
    desc = it.get('desc') or ''
    pa = v.get('playAddr') or ''
    return {
        'id': it.get('id') or '',
        'webUrl': f"https://www.tiktok.com/@{a.get('uniqueId', '')}/video/{it.get('id', '')}",
        'title': desc,
        'hashtags': list(dict.fromkeys(re.findall(r'#([a-zA-Z0-9_]+)', desc))),
        'author': {
            'uniqueId': a.get('uniqueId') or '',
            'nickname': a.get('nickname') or '',
            'avatar': a.get('avatarThumb') or a.get('avatarMedium') or '',
        },
        'duration': fmt_duration(v.get('duration')),
        'cover': v.get('cover') or v.get('originCover') or '',
        'stats': {
            'views': fmt_count(s.get('playCount')),
            'likes': fmt_count(s.get('diggCount')),
            'comments': fmt_count(s.get('commentCount')),
            'shares': fmt_count(s.get('shareCount')),
            'saves': fmt_count(s.get('collectCount')),
        },
        'music': {
            'title': m.get('title') or '',
            'author': m.get('authorName') or '',
            'url': m.get('playUrl') or '',
        },
        'playAddr': pa if isinstance(pa, str) else (pa.get('src') or ''),
    }


def load_cache():
    try:
        if time.time() - os.path.getmtime(CACHE_FILE) > CACHE_TTL:
            return None
        with open(CACHE_FILE, 'r', encoding='utf-8') as f:
            data = json.load(f)
        return data if data.get('cookies') and data.get('params') else None
    except Exception:
        return None


def save_cache(session, params):
    data = {'cookies': session.cookies.get_dict(), 'params': params}
    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp = CACHE_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, sort_keys=True)
        f.write('\n')
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, CACHE_FILE)


def boot(force=False):
    cached = None if force else load_cache()
    if cached:
        session = creq.Session(impersonate='chrome')
        for key, value in cached['cookies'].items():
            session.cookies.set(key, value)
        return session, cached['params']
    session = creq.Session(impersonate='chrome')
    res = session.get(WWW + '/@tiktok', timeout=30)
    match = UNIVERSAL.search(res.text or '')
    scope = json.loads(match.group(1)).get('__DEFAULT_SCOPE__', {}) if match else {}
    wid = (scope.get('webapp.app-context') or {}).get('wid') or ''
    params = {
        'WebIdLastTime': '0',
        'aid': '1988', 'app_language': 'en', 'app_name': 'tiktok_web',
        'browser_language': 'en-US', 'browser_name': 'Mozilla', 'browser_online': 'true',
        'browser_platform': 'MacIntel', 'browser_version': UA[8:], 'channel': 'tiktok_web',
        'cookie_enabled': 'true', 'data_collection_enabled': 'false', 'device_id': wid,
        'device_platform': 'web_pc', 'focus_state': 'true', 'from_page': 'user',
        'history_len': '3', 'is_fullscreen': 'false', 'is_page_visible': 'true',
        'language': 'en', 'os': 'mac', 'priority_region': '', 'referer': '', 'region': 'US',
        'screen_height': '1080', 'screen_width': '1920', 'tz_name': 'America/New_York',
        'user_is_login': 'false', 'webcast_language': 'en',
    }
    save_cache(session, params)
    return session, params


def signed_get(session, base, path, extra, referer, retries=2):
    query, _ = signer.sign(list({**base, **extra}.items()), UA,
                           ms_token=session.cookies.get('msToken') or '')
    for attempt in range(retries):
        if attempt:
            time.sleep(0.5 * attempt)
        res = session.get(WWW + path + '?' + query,
                          headers={'accept': '*/*', 'referer': referer}, timeout=30)
        text = res.text or ''
        if text and text.startswith('{'):
            return json.loads(text)
    raise RuntimeError('tiktok_empty_response')


def item_id_of(raw):
    s = str(raw or '').strip()
    match = VIDEO_ID.search(s)
    if match:
        return match.group(0)
    if re.search(r'(?:vm|vt|m|lite)\.tiktok\.com/|tiktok\.com/t/[A-Za-z0-9_-]+|/v/\d{6,}', s, re.I):
        try:
            r = creq.Session(impersonate='chrome').get(s, timeout=20, allow_redirects=True)
            for text in (r.url or '', r.text or ''):
                m = VIDEO_ID.search(text)
                if m:
                    return m.group(0)
        except Exception:
            pass
    return None


def fetch_item(session, base, raw):
    vid = item_id_of(raw)
    if not vid:
        raise ValueError('not a valid URL or video id')
    for _ in range(2):
        try:
            data = signed_get(session, base, '/api/item/detail/', {'itemId': vid}, WWW + '/')
            it = (data.get('itemInfo') or {}).get('itemStruct')
            if it:
                return it
        except RuntimeError:
            pass
    raise RuntimeError('item_not_found')


def video_detail(session, base, raw):
    return normalize(fetch_item(session, base, raw))


def search(session, base, keyword, count=10):
    for _ in range(2):
        try:
            data = signed_get(session, base, '/api/search/item/full/',
                              {'keyword': keyword, 'count': str(count), 'offset': '0', 'from_page': 'search'},
                              WWW + '/search')
            return [normalize(it) for it in (data.get('item_list') or [])[:count]]
        except RuntimeError:
            pass
    raise RuntimeError('search_empty')


def get_media(session, url):
    for attempt in range(3):
        try:
            res = session.get(url, headers={'referer': WWW + '/'}, timeout=60)
            if res.status_code == 200 and res.content:
                return res.content, res.headers.get('content-type', '')
        except Exception:
            pass
        time.sleep(0.5 * (attempt + 1))
    raise RuntimeError('media_download_failed')


def download(session, base, raw, out_file='', kind='auto', custom=0):
    if kind not in ('auto', 'video', 'photo', 'audio'):
        raise ValueError('unknown download type')
    if isinstance(custom, str):
        custom = int(custom or 0) if (not custom or custom.isdigit()) else -1
    if custom < 0:
        raise ValueError('custom must be a positive integer')
    it = fetch_item(session, base, raw)
    meta = normalize(it)
    stem = re.sub(r'[^A-Za-z0-9_.-]', '_',
                  f"{meta.get('author', {}).get('uniqueId') or 'tiktok'}_{meta.get('id') or 'media'}")
    images = ((it.get('imagePost') or {}).get('images') or [])
    music = it.get('music') or {}
    if kind == 'auto':
        kind = 'photo' if images else ('video' if meta['playAddr'] else ('audio' if music.get('playUrl') else ''))
    if custom and kind != 'photo':
        raise RuntimeError('custom_photo_only')
    if kind == 'photo':
        urls = []
        for img in images:
            u = img.get('imageURL') or {}
            url = (u.get('urlList') or [None])[0] if isinstance(u, dict) else None
            if url:
                urls.append(url)
        if not urls:
            raise RuntimeError('photo_missing')
        total = len(urls)
        if custom:
            if total < custom:
                raise RuntimeError('photo_count_insufficient')
            urls = urls[:custom]
        folder = out_file or stem
        os.makedirs(folder, exist_ok=True)
        files = []
        for i, url in enumerate(urls, 1):
            data, _ = get_media(session, url)
            dest = os.path.join(folder, f'{i:02d}.jpg')
            with open(dest, 'wb') as f:
                f.write(data)
            files.append(os.path.abspath(dest))
        return {'mediaType': 'photo', 'count': len(urls), 'total': total,
                'photos': urls, 'files': files, 'meta': meta}
    if kind == 'audio':
        url = music.get('playUrl') or ''
        if not url:
            raise RuntimeError('audio_missing')
        data, ctype = get_media(session, url)
        dest = out_file or stem + ('.m4a' if 'mp4' in ctype else '.mp3')
        with open(dest, 'wb') as f:
            f.write(data)
        return {'mediaType': 'audio', 'file': os.path.abspath(dest), 'bytes': len(data),
                'type': ctype, 'title': music.get('title') or '',
                'author': music.get('authorName') or '', 'audioUrl': url, 'meta': meta}
    url = meta['playAddr']
    if not url:
        raise RuntimeError('playAddr_missing')
    data, ctype = get_media(session, url)
    dest = out_file or stem + '.mp4'
    with open(dest, 'wb') as f:
        f.write(data)
    return {'mediaType': 'video', 'file': os.path.abspath(dest), 'bytes': len(data),
            'type': ctype, 'video': meta}


def normalize_user(u):
    a = u.get('user_info') or u.get('user') or {}
    avatar = a.get('avatar_thumb') or a.get('avatarMedium') or {}
    av = avatar.get('url_list', [''])[0] if isinstance(avatar, dict) else (avatar.get('url') or '')
    uid = a.get('uid') or a.get('id') or ''
    uname = a.get('unique_id') or a.get('uniqueId') or ''
    return {
        'id': uid,
        'secUid': a.get('sec_uid') or a.get('secUid') or '',
        'uniqueId': uname,
        'nickname': a.get('nickname') or '',
        'bio': a.get('signature') or '',
        'avatar': av,
        'webUrl': f'https://www.tiktok.com/@{uname}',
        'followers': fmt_count(a.get('follower_count') or (a.get('stats') or {}).get('followerCount')),
        'likes': fmt_count(a.get('total_favorited') or (a.get('stats') or {}).get('heartCount')),
    }


def search_users(session, base, name, count=10):
    for _ in range(2):
        try:
            data = signed_get(session, base, '/api/search/user/full/',
                              {'keyword': name, 'count': str(count), 'cursor': '0', 'from_page': 'search'},
                              WWW + '/search')
            return [normalize_user(u) for u in (data.get('user_list') or [])[:count]]
        except RuntimeError:
            pass
    raise RuntimeError('user_search_empty')


def load_stalk_cache():
    try:
        with open(STALK_CACHE_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {}


def save_stalk_cache(cache):
    now = time.time()
    cache = {k: v for k, v in cache.items() if now - v.get('at', 0) < STALK_CACHE_TTL}
    os.makedirs(CACHE_DIR, exist_ok=True)
    tmp = STALK_CACHE_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(cache, f, indent=2, sort_keys=True)
        f.write('\n')
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, STALK_CACHE_FILE)


def stalk(session, base, target, count=10):
    raw = str(target or '').strip()
    cache = load_stalk_cache()
    key = f'{raw.lower()}|{count}'
    hit = cache.get(key)
    if hit and time.time() - hit.get('at', 0) < STALK_CACHE_TTL:
        return hit['data']
    handle = raw[1:] if raw.startswith('@') else raw
    user = None
    sec_uid = raw if raw.startswith('MS4wLj') else ''
    unique_id = ''
    info = {}
    status = 200

    if not sec_uid and not raw.isdigit():
        for attempt in range(3):
            if attempt:
                time.sleep(0.6 * attempt)
            page = session.get(f'{WWW}/@{handle}', headers={'accept-language': 'en-US,en;q=0.9'}, timeout=30)
            status = page.status_code
            match = UNIVERSAL.search(page.text or '')
            scope = json.loads(match.group(1)).get('__DEFAULT_SCOPE__', {}) if match else {}
            info = (scope.get('webapp.user-detail') or {}).get('userInfo') or {}
            if info.get('user'):
                break
        if (info.get('user') or {}).get('secUid'):
            sec_uid = info['user']['secUid']
            unique_id = info['user'].get('uniqueId') or handle

    if not sec_uid:
        users = search_users(session, base, handle, 10)
        user = next((u for u in users
                     if u['uniqueId'].lower() == handle.lower() or u['id'] == handle), None)
        if not user and not raw.startswith('@'):
            user = users[0] if users else None
        if user:
            sec_uid = user['secUid']
            unique_id = user['uniqueId']
    if not sec_uid:
        return {'status': 200, 'private': True, 'verified': False, 'business': False,
                'seller': False, 'id': '', 'secUid': '', 'name': '', 'username': handle,
                'bio': '', 'avatar': '', 'category': '', 'liked': '0', 'likes': '0',
                'followers': '0', 'following': '0', 'friends': '0', 'videos': '0',
                'reposts': '0', 'views': '0'}

    data = {}
    for _ in range(2):
        try:
            data = signed_get(session, base, '/api/post/item_list/',
                              {'secUid': sec_uid, 'count': str(count), 'cursor': '0',
                               'post_item_list_request_type': '0', 'coverFormat': '2'},
                              WWW + '/')
            break
        except RuntimeError:
            pass
    if not unique_id and data.get('itemList'):
        unique_id = (data['itemList'][0].get('author') or {}).get('uniqueId') or ''

    if not info.get('user') and unique_id:
        for attempt in range(3):
            if attempt:
                time.sleep(0.6 * attempt)
            page = session.get(f'{WWW}/@{unique_id}', headers={'accept-language': 'en-US,en;q=0.9'}, timeout=30)
            status = page.status_code
            match = UNIVERSAL.search(page.text or '')
            scope = json.loads(match.group(1)).get('__DEFAULT_SCOPE__', {}) if match else {}
            info = (scope.get('webapp.user-detail') or {}).get('userInfo') or {}
            if info.get('user'):
                break
    if not info.get('user') and not data.get('itemList'):
        raise RuntimeError('tiktok_throttled')

    u = info.get('user') or {}
    st = info.get('stats') or info.get('statsV2') or {}
    if not unique_id:
        unique_id = u.get('uniqueId') or (user or {}).get('uniqueId') or ''
    private = bool(u.get('privateAccount'))
    commerce = u.get('commerceUserInfo') or {}
    posts = data.get('itemList') or []
    profile = {
        'status': status,
        'private': private,
        'verified': bool(u.get('verified')),
        'business': bool(commerce.get('commerceUser') or u.get('isOrganization')),
        'seller': bool(u.get('ttSeller')),
        'id': str(u.get('id') or (user or {}).get('id') or ''),
        'secUid': str(u.get('secUid') or sec_uid or ''),
        'name': u.get('nickname') or (user or {}).get('nickname') or '',
        'username': unique_id or (user or {}).get('uniqueId') or '',
        'bio': u.get('signature') or (user or {}).get('bio') or '',
        'avatar': u.get('avatarLarger') or u.get('avatarMedium') or (user or {}).get('avatar') or '',
        'category': commerce.get('category') or '',
        'liked': fmt_count(st.get('diggCount')),
        'likes': fmt_count(st.get('heartCount') or st.get('heart')),
        'followers': fmt_count(st.get('followerCount')),
        'following': fmt_count(st.get('followingCount')),
        'friends': fmt_count(st.get('friendCount')),
        'videos': fmt_count(st.get('videoCount')),
        'reposts': fmt_count(sum((it.get('stats') or {}).get('shareCount', 0) for it in posts)),
        'views': fmt_count(sum((it.get('stats') or {}).get('playCount', 0) for it in posts)),
    }
    cache[key] = {'at': time.time(), 'data': profile}
    save_stalk_cache(cache)
    return profile


def stalk_by_name(session, base, name, count=10):
    users = search_users(session, base, name, 10)
    if not users:
        raise RuntimeError('user_search_empty')
    return stalk(session, base, f'@{users[0]["uniqueId"]}', count)


def live_stats(username, wait=25):
    try:
        from piratetok_live import TikTokLiveClient, EventType
    except ImportError:
        return {}
    stats = {}
    async def run():
        client = TikTokLiveClient(username)
        def got(key, value):
            if value is not None:
                stats[key] = int(value)
                if len(stats) == 3:
                    client.disconnect()
        @client.on(EventType.like)
        def on_like(evt):
            got('likes', evt.data.get('total'))
        @client.on(EventType.gift)
        def on_gift(evt):
            got('gifts', evt.data.get('room_fan_ticket_count'))
        @client.on(EventType.share)
        def on_share(evt):
            got('shares', evt.data.get('share_count'))
        try:
            await asyncio.wait_for(client.connect(), timeout=wait)
        except Exception:
            pass
    try:
        asyncio.run(run())
    except Exception:
        pass
    return stats


def live(session, base, raw):
    target = str(raw or '').strip()
    match = ROOM_ID.search(target)
    room_id = match.group(1) if match else (target if target.isdigit() else '')
    url = target
    if not room_id and re.search(r'(?:vm|vt|m|lite)\.tiktok\.com/|tiktok\.com/t/[A-Za-z0-9_-]+', target, re.I):
        try:
            url = session.get(target, timeout=20, allow_redirects=True).url or target
            match = ROOM_ID.search(url)
            room_id = match.group(1) if match else ''
        except Exception:
            pass
    if not room_id:
        m = re.search(r'/@([A-Za-z0-9_.-]+)', url)
        handle = m.group(1) if m else (target.lstrip('@') if re.fullmatch(r'@?[A-Za-z0-9_.-]+', target) else '')
        if handle:
            page = session.get(f'{WWW}/@{handle}', headers={'accept-language': 'en-US,en;q=0.9'}, timeout=30)
            body = page.text or ''
            match = UNIVERSAL.search(body)
            scope = json.loads(match.group(1)).get('__DEFAULT_SCOPE__', {}) if match else {}
            room_id = str((scope.get('webapp.user-detail') or {}).get('userInfo', {}).get('user', {}).get('roomId') or '')
            if not room_id:
                match = ROOM_ID.search(body)
                room_id = match.group(1) if match else ''
    if not room_id:
        raise RuntimeError('live_room_missing')
    res = session.get(WEBCAST + '/webcast/room/info/',
                      params={'aid': '1988', 'room_id': room_id}, timeout=30)
    try:
        data = res.json()
    except ValueError:
        raise RuntimeError('live_empty_response')
    if data.get('status_code') != 0:
        raise RuntimeError('live_room_not_found')
    x = data.get('data') or {}
    o = x.get('owner') or {}
    st = x.get('stats') or {}
    su = x.get('stream_url') or {}
    live_now = int(x.get('status') or 0) == 2
    stream_url = ''
    if live_now:
        pull = ((su.get('live_core_sdk_data') or {}).get('pull_data') or {}).get('stream_data') or ''
        try:
            qualities = json.loads(pull).get('data') or {}
            for key in ('origin', 'hd', 'ao'):
                q = (qualities.get(key) or {}).get('main') or {}
                stream_url = q.get('flv') or q.get('hls') or ''
                if stream_url:
                    break
        except ValueError:
            pass
        if not stream_url:
            flv = su.get('flv_pull_url') or {}
            stream_url = next(iter(flv.values()), '') or su.get('hls_pull_url') or ''
    av = o.get('avatar_large') or o.get('avatar_medium') or o.get('avatar_thumb') or {}
    cov = x.get('cover') or {}
    top_fans = x.get('top_fans') or []
    gifts = st.get('fan_ticket') or sum(t.get('fan_ticket') or 0 for t in top_fans)
    gift_senders = st.get('gift_uv_count') or sum(1 for t in top_fans if (t.get('fan_ticket') or 0) > 0)
    likes = fmt_count(x.get('like_count') or st.get('like_count') or st.get('digg_count'))
    shares = fmt_count(st.get('share_count'))
    if live_now and (o.get('display_id') or ''):
        ws = live_stats(o['display_id'])
        if 'likes' in ws:
            likes = fmt_count(ws['likes'])
        if 'gifts' in ws:
            gifts = ws['gifts']
        if 'shares' in ws:
            shares = fmt_count(ws['shares'])
    return {
        'status': 200,
        'live': live_now,
        'id': str(x.get('id_str') or room_id),
        'title': x.get('title') or x.get('short_title') or '',
        'username': o.get('display_id') or '',
        'nickname': o.get('nickname') or '',
        'avatar': (av.get('url_list') or [''])[0] if isinstance(av, dict) else '',
        'cover': (cov.get('url_list') or [''])[0] if isinstance(cov, dict) else (cov.get('uri') or ''),
        'viewers': fmt_count(x.get('user_count') or st.get('watch_user_count')),
        'totalViewers': fmt_count(st.get('total_user')),
        'likes': likes,
        'comments': fmt_count(st.get('comment_count')),
        'shares': shares,
        'followers': fmt_count((o.get('follow_info') or {}).get('follower_count')),
        'followersGained': fmt_count(st.get('follow_count')),
        'gifts': fmt_count(gifts),
        'giftSenders': fmt_count(gift_senders),
        'shareUrl': x.get('share_url') or '',
        'streamUrl': stream_url,
    }


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else ''
    args = sys.argv[2:]
    if mode not in ('search', 'detail', 'download', 'users', 'stalk', 'user', 'live') or not args:
        print('usage: python3 tiktok_direct.py <search|detail|download|users|stalk|user|live> <arg> [arg]', file=sys.stderr)
        sys.exit(1)
    session, base = boot()
    n = int(args[1]) if len(args) > 1 and args[1].isdigit() else 10
    def run(sess, cfg):
        if mode == 'search':
            return search(sess, cfg, args[0], n)
        if mode == 'detail':
            return video_detail(sess, cfg, args[0])
        if mode == 'download':
            out = args[1] if len(args) > 1 else ''
            kind = args[2] if len(args) > 2 else ''
            custom = args[3] if len(args) > 3 else ''
            if out in ('video', 'photo', 'audio') and not kind:
                kind, out = out, ''
            return download(sess, cfg, args[0], out, kind or 'auto', custom)
        if mode == 'users':
            return search_users(sess, cfg, args[0], n)
        if mode == 'user':
            return stalk_by_name(sess, cfg, args[0], n)
        if mode == 'live':
            return live(sess, cfg, args[0])
        return stalk(sess, cfg, args[0], n)
    try:
        out = run(session, base)
    except RuntimeError as err:
        if str(err) in ('photo_missing', 'playAddr_missing', 'audio_missing',
                        'media_missing', 'item_not_found', 'media_download_failed',
                        'photo_count_insufficient', 'custom_photo_only',
                        'live_room_missing', 'live_room_not_found', 'live_empty_response'):
            print(err, file=sys.stderr)
            sys.exit(1)
        if not any(k in str(err) for k in ('empty', 'throttled')):
            raise
        try:
            os.remove(CACHE_FILE)
        except OSError:
            pass
        session, base = boot(force=True)
        out = run(session, base)
    except ValueError as err:
        print(err, file=sys.stderr)
        sys.exit(1)
    print(json.dumps(out, ensure_ascii=False))
