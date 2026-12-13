import {
  listingChecklistProblems,
  type ChecklistInput,
} from './listing-checklist.js';

const house: ChecklistInput = {
  floorArea: '120.00',
  lotArea: '200.00',
  bedrooms: 3,
  bathrooms: 2,
  propertyType: {
    requiresFloorArea: true,
    requiresLotArea: true,
    requiresRooms: true,
  },
  photoCount: 3,
  professionalStatus: 'VERIFIED',
};

describe('listingChecklistProblems', () => {
  it('passes a complete listing', () => {
    expect(listingChecklistProblems(house)).toEqual([]);
  });

  it('asks only for the fields the property type needs', () => {
    const lot = {
      ...house,
      floorArea: null,
      bedrooms: null,
      bathrooms: null,
      propertyType: {
        requiresFloorArea: false,
        requiresLotArea: true,
        requiresRooms: false,
      },
    };
    expect(listingChecklistProblems(lot)).toEqual([]);
    expect(listingChecklistProblems({ ...lot, lotArea: null })).toEqual([
      'lotArea is required for this property type.',
    ]);
  });

  it('lists every problem at once', () => {
    const problems = listingChecklistProblems({
      ...house,
      floorArea: null,
      bathrooms: null,
      photoCount: 2,
      professionalStatus: 'PENDING',
    });
    expect(problems).toHaveLength(4);
    expect(problems.join(' ')).toMatch(
      /floorArea.*bedrooms.*3 photos.*verified/,
    );
  });
});
