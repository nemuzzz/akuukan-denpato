"""Application validation, independent of HTTP and SQLite."""
import copy
import re


class ValidationError(ValueError):
    pass


_ID_RE = re.compile(r'[A-Za-z0-9_-]{1,100}')
_HEX_COLOR_RE = re.compile(r'#[0-9a-fA-F]{6}')
_DATA_IMAGE_RE = re.compile(r'data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=\s]+')
_ASSET_PATH_RE = re.compile(r'assets/[0-9a-f]{64}\.(?:png|jpg|jpeg|webp|gif)')
_FORBIDDEN_NAMES = frozenset({'__proto__', 'constructor', 'prototype'})


def validate_library(source):
    data = copy.deepcopy(source)

    def require(test, message):
        if not test:
            raise ValidationError(message)

    def name_ok(value):
        return (
            isinstance(value, str)
            and len(value) <= 100
            and len(value.strip()) > 0
            and value not in _FORBIDDEN_NAMES
        )

    def valid_id(value):
        return isinstance(value, str) and bool(_ID_RE.fullmatch(value))

    require(isinstance(data, dict) and data.get('version') == 2, '需要 v2 数据格式。')
    worlds = data.get('worlds')
    require(isinstance(worlds, list) and 0 < len(worlds) <= 1000, '亚空间列表无效。')

    ids, world_names = set(), set()
    normalized_worlds = []
    for world in worlds:
        require(isinstance(world, dict), '亚空间格式无效。')
        wid, wname = world.get('id'), world.get('name')
        require(valid_id(wid) and wid not in ids and name_ok(wname) and wname not in world_names, '亚空间 ID 或名称重复/无效。')
        ids.add(wid)
        world_names.add(wname)
        theme = world.get('theme')
        require(isinstance(theme, str) and bool(_HEX_COLOR_RE.fullmatch(theme)), '主题色无效。')

        entries = world.get('entries')
        require(isinstance(entries, list) and len(entries) <= 10000, '词条列表无效。')
        local, titles = {}, set()
        normalized_entries = []
        for entry in entries:
            require(isinstance(entry, dict), '词条格式无效。')
            eid, title = entry.get('id'), entry.get('title')
            require(valid_id(eid) and eid not in ids and name_ok(title) and title not in titles, '词条 ID 或名称重复/无效。')
            ids.add(eid)
            titles.add(title)
            local[eid] = entry

            position = entry.get('position')
            require(type(position) is int and 0 <= position <= 1000000, '词条顺序无效。')
            parent_id = entry.get('parentId')
            require(parent_id is None or valid_id(parent_id), '上级词条 ID 无效。')
            html = entry.get('html')
            require(isinstance(html, str) and len(html) <= 20_000_000, '词条正文无效或过大。')
            category = entry.get('category')
            require(isinstance(category, str) and len(category) <= 100, '词条标签无效。')
            visibility = entry.get('visibility', 'public')
            require(visibility in ('public', 'draft'), '词条可见性无效。')

            info = entry.get('info')
            require(isinstance(info, dict) and isinstance(info.get('title'), str) and len(info['title']) <= 100, '资讯卡标题无效。')
            caption = info.get('caption', '')
            require(isinstance(caption, str) and len(caption) <= 200, '图片说明无效。')
            image = info.get('image', '')
            require(
                isinstance(image, str)
                and len(image) <= 7_500_000
                and (not image or bool(_DATA_IMAGE_RE.fullmatch(image)) or bool(_ASSET_PATH_RE.fullmatch(image))),
                '图片格式无效。',
            )
            fields = info.get('fields')
            require(isinstance(fields, list) and len(fields) <= 1000, '资讯字段无效。')
            normalized_fields = []
            for field in fields:
                require(
                    isinstance(field, dict)
                    and isinstance(field.get('label'), str)
                    and len(field['label']) <= 60
                    and len(field['label'].strip()) > 0
                    and isinstance(field.get('value'), str)
                    and len(field['value']) <= 2000,
                    '资讯字段格式无效。',
                )
                normalized_fields.append({'label': field['label'], 'value': field['value']})

            normalized_entries.append({
                'id': eid,
                'title': title,
                'parentId': parent_id,
                'position': position,
                'category': category,
                'visibility': visibility,
                'html': html,
                'info': {
                    'title': info['title'],
                    'image': image,
                    'caption': caption,
                    'illustration': bool(info.get('illustration', False)),
                    'fields': normalized_fields,
                },
            })

        for entry in normalized_entries:
            seen = {entry['id']}
            parent = entry['parentId']
            while parent is not None:
                require(parent in local, '上级词条不存在或不属于当前亚空间。')
                require(parent not in seen, '不能将词条放进自身或其下级。')
                seen.add(parent)
                parent = local[parent].get('parentId')

        normalized_worlds.append({
            'id': wid,
            'name': wname,
            'theme': theme.lower(),
            'entries': normalized_entries,
        })

    active = data.get('active')
    if active is None:
        active = {}
    require(isinstance(active, dict), '当前选择无效。')
    active_world = next((w for w in normalized_worlds if w['id'] == active.get('worldId')), normalized_worlds[0])
    active_entry = next((e for e in active_world['entries'] if e['id'] == active.get('entryId')), None)
    return {
        'version': 2,
        'worlds': normalized_worlds,
        'active': {
            'worldId': active_world['id'],
            'entryId': active_entry['id'] if active_entry else None,
        },
    }
