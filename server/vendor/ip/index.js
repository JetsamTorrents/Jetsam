/* SPDX-License-Identifier: GPL-3.0-or-later */
import ipaddr from 'ipaddr.js';

const ip = {};

ip.toBuffer = function (ipStr, buff, offset) {
  offset = ~~offset;
  try {
    const parsed = ipaddr.parse(ipStr);
    const bytes = parsed.toByteArray();
    const result = buff || Buffer.alloc(offset + bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      result[offset + i] = bytes[i];
    }
    return result;
  } catch (_) {
    throw new Error(`Invalid ip address: ${ipStr}`);
  }
};

ip.toString = function (buff, offset, length) {
  offset = ~~offset;
  length = length || (buff.length - offset);
  try {
    if (length === 4) {
      const bytes = buff.slice(offset, offset + length);
      return ipaddr.fromByteArray(bytes).toString();
    } else if (length === 16) {
      const bytes = buff.slice(offset, offset + length);
      return ipaddr.fromByteArray(bytes).toString();
    }
  } catch (_) {}
  if (length === 4) {
    const result = [];
    for (let i = 0; i < length; i++) {
      result.push(buff[offset + i]);
    }
    return result.join('.');
  }
  if (length === 16) {
    const result = [];
    for (let i = 0; i < length; i += 2) {
      result.push(buff.readUInt16BE(offset + i).toString(16));
    }
    const str = result.join(':');
    return str.replace(/(^|:)0(:0)*:0(:|$)/, '$1::$3').replace(/:{3,4}/, '::');
  }
  return '';
};

const ipv4Regex = /^(\d{1,3}\.){3,3}\d{1,3}$/;
ip.isV4Format = function (ipStr) {
  return ipv4Regex.test(ipStr);
};

const ipv6Regex = /^(::)?(((\d{1,3}\.){3}(\d{1,3}){1})?([0-9a-f]){0,4}:{0,2}){1,8}(::)?$/i;
ip.isV6Format = function (ipStr) {
  return ipv6Regex.test(ipStr);
};

ip.isPublic = function (addr) {
  try {
    const parsed = ipaddr.parse(addr);
    const range = parsed.range();
    return range === 'unicast';
  } catch (_) {
    return false;
  }
};

ip.isPrivate = function (addr) {
  try {
    const parsed = ipaddr.parse(addr);
    const range = parsed.range();
    return range === 'private' || range === 'link' || range === 'loopback';
  } catch (_) {
    return false;
  }
};

ip.isLoopback = function (addr) {
  try {
    const parsed = ipaddr.parse(addr);
    return parsed.kind() === 'ipv4' ? parsed.octets[0] === 127 : parsed.toString() === '::1';
  } catch (_) {
    return false;
  }
};

ip.isV4 = function (addr) {
  try {
    const parsed = ipaddr.parse(addr);
    return parsed.kind() === 'ipv4';
  } catch (_) {
    return false;
  }
};

ip.isV6 = function (addr) {
  try {
    const parsed = ipaddr.parse(addr);
    return parsed.kind() === 'ipv6';
  } catch (_) {
    return false;
  }
};

ip.isValid = function (addr) {
  try {
    ipaddr.parse(addr);
    return true;
  } catch (_) {
    return false;
  }
};

export default ip;
