import { describe, expect, it } from 'vitest'
import { groupMetadataEntries, type MetadataEntry } from './metadata'

describe('metadata inventory grouping', () => {
  const entries: MetadataEntry[] = [
    { key: 'GPSLatitude', value: '23.7', group: 'Image' },
    { key: 'GPSLongitude', value: '90.4', group: 'Image' },
    { key: 'Model', value: 'Camera X', group: 'Image' },
    { key: 'DateTimeOriginal', value: '2026-12-04T10:00:00.000Z', group: 'Image' },
    { key: 'Artist', value: 'Example Creator', group: 'ID3 tags' },
    { key: 'Last modified by', value: 'Example User', group: 'Office properties' },
    { key: 'ImageDescription', value: 'Personal note', group: 'Image' },
    { key: 'Page count', value: '4', group: 'Structure' }
  ]

  it('groups location, capture, identity, descriptive and technical fields', () => {
    const grouped = groupMetadataEntries(entries)
    expect(grouped.map(section => section.title)).toEqual([
      'Location',
      'Device & capture',
      'Author & identity',
      'Descriptions & tags',
      'Other details'
    ])
    expect(grouped.find(section => section.title === 'Location')?.entries.map(entry => entry.key)).toEqual(['GPSLatitude', 'GPSLongitude'])
    expect(grouped.find(section => section.title === 'Device & capture')?.entries.map(entry => entry.key)).toEqual(['Model', 'DateTimeOriginal'])
    expect(grouped.find(section => section.title === 'Author & identity')?.entries.map(entry => entry.key)).toEqual(['Artist', 'Last modified by'])
    expect(grouped.find(section => section.title === 'Descriptions & tags')?.entries.map(entry => entry.key)).toEqual(['ImageDescription'])
    expect(grouped.find(section => section.title === 'Other details')?.entries.map(entry => entry.key)).toEqual(['Page count'])
  })

  it('omits empty sections and preserves the original entry objects and values', () => {
    const onlyLocation = [entries[0]]
    const grouped = groupMetadataEntries(onlyLocation)
    expect(grouped).toHaveLength(1)
    expect(grouped[0].entries[0]).toBe(entries[0])
    expect(grouped[0].entries[0].value).toBe('23.7')
  })

  it('keeps unknown fields visible in Other details instead of dropping them', () => {
    const grouped = groupMetadataEntries([{ key: 'UnknownVendorField', value: 'retained', group: 'Image' }])
    expect(grouped).toHaveLength(1)
    expect(grouped[0].title).toBe('Other details')
    expect(grouped[0].entries[0].value).toBe('retained')
  })
})
